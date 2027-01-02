// 2.1.114: the lines a GPT-Live call writes while its text is still open (runtime/calls/live/mic-turns.ts, voice-events.ts).
// Whatever makes an agent act hangs on the finished text, never on a stored row: a call with such early lines wakes and tells
// the same agents at the same moment as one without; no word stands twice in the chat or the caption; a wait for the person's
// answer (chat.read with others) is not over because two people talk at the microphone. Plus calls.micTurn, the window's way in.
// Owns: these assertions only. Never: a real model, microphone or provider.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CallLineMeta } from '../../../src/shared/model/call.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import { MIC_TURN_MAX } from '../../../src/shared/model/mic-turn.ts';
import type { VoicesAnswer, VoicesAsk } from '../../../src/shared/voice/voices.ts';
import { severalVoices, takeMicTurn, useVoicesAsk } from '../../../src/runtime/calls/live/mic-turns.ts';
import { setLive } from '../../../src/runtime/calls/live/live-wiring.ts';
import { setRemovedHere } from '../../../src/runtime/devices/removed-here.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { stopVoice, voiceCallsOf, wireVoice } from '../../../src/runtime/calls/voice/wiring.ts';
import { register as callsVoice } from '../../../src/runtime/rpc/handlers/calls-voice.ts';
import { chatTools } from '../../../src/runtime/tools/builtin/chat.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { NO_MESSAGES } from '../../../src/runtime/waits/short.ts';
import { OWNER, TestClient, rpcFixture, s1Table } from '../rpc/s1-helpers.ts';
import { VOICE, fakeSession, liveSetup } from './live-fixture.ts';

const tick = () => new Promise((resolve) => setImmediate(resolve));
const TALK: Array<[voice: number, said: string]> = [
  [1, 'Wir fangen mit dem Angebot an.'], [2, 'Die Zahlen sind schon alle geprüft.'], [1, 'Dann fehlt nur noch die Bank.'],
  [2, 'Den Termin mache ich morgen früh.'], [1, 'Ava, bitte schreib das in das Protokoll.'],
];
const WHOLE = TALK.map(([, said]) => said).join(' ');

/** A GPT-Live call in which two people talk at one microphone and the voice hears it all as one text. */
async function call(hears: boolean) {
  const s = liveSetup();
  const words = new Map<number, string>();
  const asks: VoicesAsk[] = [];
  useVoicesAsk(s.hub, async (ask): Promise<VoicesAnswer> => {
    asks.push(ask);
    if (!hears) return 'none';
    const turns = ask.pieces.filter((piece) => piece.text.startsWith('New piece')).map((piece) => ({ turn: Number(/\d+/.exec(piece.text)![0]), words: words.get(piece.pcm[1]!), speaker: `Speaker ${piece.pcm[0]}`, was: null }));
    return { text: JSON.stringify({ turns }) };
  }, s.timers);
  const entry = s.startCall();
  const session = fakeSession();
  const sink = s.hub.attachVoice('call_1', session, VOICE);
  await s.flush();
  const from = s.clock.now();
  const heard: Array<[at: number, text: string, source: string]> = [];
  s.hub.onUtterance((_callId, text, source) => { heard.push([s.clock.now() - from, text, source]); });
  const waited: Array<{ at: number; line: string }> = [];
  // A wait for an answer looks again and again; here at every line that is written.
  const ava = { services: s.services, agent: s.services.org.get('ag_ava'), runId: 'run_1', signal: new AbortController().signal } as unknown as ToolContext;
  const since = `${s.call} #${s.services.chats.messages(s.call, { limit: 1 }).at(-1)?.seq ?? 0}`;
  const off = s.services.bus.on('message.created', () => {
    const at = s.clock.now() - from;
    void chatTools.find((tool) => tool.name === 'chat.answers')!.run({ after: [since] }, ava).then((out) => {
      const line = out.content.map((part) => (part.type === 'text' ? part.text : '')).join('');
      if (line !== NO_MESSAGES && !waited.length) waited.push({ at, line });
    });
  });
  let text = '';
  let taken = 0;
  /** `wordsLate`: the microphone's turn is here before the live voice wrote its first word. */
  const say = async ([voice, said]: readonly [number, string], wordsLate = false) => {
    const at = s.clock.now();
    s.timers.advance(1_200);
    const write = () => { for (const word of said.split(' ')) { text = text ? `${text} ${word}` : word; sink.heardPartial(text, 'person-mic'); s.timers.advance(200); } };
    if (!wordsLate) write();
    words.set(++taken, said);
    takeMicTurn(s.hub, 'call_1', { began: s.clock.now() - at, ended: 500, whole: true, pcm: Uint8Array.of(voice, taken) });
    if (wordsLate) write();
    await tick();
    s.timers.advance(500);
    await s.flush();
  };
  const rows = () => (s.chats.messages(s.call, { limit: 100 }) as Message[]).filter((row) => row.authorKind === 'human' && (row.meta?.call as CallLineMeta | undefined)?.id === 'call_1');
  const speaker = (row: Message) => (row.meta?.call as CallLineMeta).speaker;
  const people = () => entry.lines.filter((line) => line.who === 'person').map((line) => line.text);
  return { s, entry, session, sink, asks, heard, waited, off, say, rows, speaker, people, text: () => text, caption: () => entry.state.caption.map((line) => line.text).join('\n') };
}

test('early lines: no agent acts on one, and at the text\'s end every agent acts exactly as in a call without them', async () => {
  const runs: unknown[] = [];
  for (const hears of [true, false]) {
    const c = await call(hears);
    for (const turn of TALK) await c.say(turn);
    assert.equal(c.rows().length > 1, hears, 'only with the voices known do lines stand in the chat before the end');
    assert.deepEqual([c.heard, c.people(), c.s.executor.calls.length, c.session.said.filter((line) => line.startsWith('tell')), c.waited], [[], [], 0, [], []], 'nobody acts while the people still talk');
    c.sink.heard(c.text(), 'person-mic');
    await c.s.flush();
    c.s.timers.advance(20_000);
    await c.s.flush();
    assert.deepEqual(c.heard.map(([, text, source]) => [text, source]), [[WHOLE, 'person-mic']], 'heard once, as a whole');
    assert.deepEqual(c.people(), [WHOLE]);
    assert.equal(c.waited.length, 1, 'now the wait for an answer is over');
    runs.push({ heard: c.heard, said: c.session.said, waited: c.waited[0]!.at, turns: c.s.executor.calls.map((one) => [one.request.agentId, one.request.conversationId]), steered: c.s.executor.steered.map((one) => [one.agentId, one.at]) });
    c.off();
    c.s.live.stop();
  }
  assert.deepEqual(runs[0], runs[1]);
});

test('early lines: at the end no word stands twice, in the chat or in the caption, and each line has its voice', async () => {
  const c = await call(true);
  for (const turn of TALK) await c.say(turn);
  const early = c.rows().map((row) => row.body);
  assert.ok(early.length >= 2);
  assert.ok(c.caption().includes('Protokoll'));
  assert.ok(!c.caption().includes('Angebot'), 'the caption shows only what stands in no line yet');
  c.sink.heard(c.text(), 'person-mic');
  assert.ok(!c.caption().includes('Angebot'));
  await tick();
  c.s.timers.advance(10_000);
  await tick();
  assert.equal(c.rows().map((row) => row.body).join(' '), WHOLE, 'every word once, in its order');
  assert.deepEqual(c.rows().slice(0, early.length).map((row) => row.body), early, 'what stood there stays as it was');
  assert.deepEqual(c.rows().map((row) => [c.speaker(row), row.body]), TALK.map(([voice, said]) => [`Speaker ${voice}`, said]));
  assert.equal(new Set(c.rows().map((row) => row.id)).size, TALK.length);
  c.s.live.stop();
});

test('each line, early or at the end, names the PC whose microphone heard it, as in a call with one voice', async () => {
  for (const [hears, lines] of [[true, TALK.length], [false, 1]] as const) {
    const c = await call(hears);
    new DevicesRepo(c.s.services.db).upsert({ id: 'pc', name: 'Laptop', kind: 'pc', role: 'home', fingerprint: 'fp', publicKey: 'key_pc', addresses: [], caps: {}, status: 'online', self: true } as DeviceRecord);
    for (const turn of TALK) await c.say(turn);
    assert.deepEqual([...new Set(c.rows().map((row) => row.meta.device))], hears ? ['key_pc'] : [], 'while they still talk');
    c.sink.heard(c.text(), 'person-mic');
    await tick();
    c.s.timers.advance(10_000);
    await tick();
    assert.deepEqual(c.rows().map((row) => row.meta.device), Array.from({ length: lines }, () => 'key_pc'));
    c.s.live.stop();
  }
});

test('a first turn that is here before its first word is not lost', async () => {
  const c = await call(true);
  await c.say(TALK[0]!, true);
  for (const turn of TALK.slice(1)) await c.say(turn);
  c.sink.heard(c.text(), 'person-mic');
  await tick();
  c.s.timers.advance(5_000);
  await tick();
  assert.deepEqual(c.rows().map((row) => [c.speaker(row), row.body]), TALK.map(([voice, said]) => [`Speaker ${voice}`, said]));
  c.s.live.stop();
});

test('one person alone: one whole line per text and no label, as before', async () => {
  const c = await call(true);
  for (const [, said] of TALK) await c.say([1, said]);
  assert.equal(c.rows().length, 0, 'nothing is written while the text is open');
  c.sink.heard(c.text(), 'person-mic');
  await tick();
  assert.deepEqual(c.rows().map((row) => [c.speaker(row), row.body]), [[undefined, WHOLE]]);
  assert.equal(severalVoices(c.s.hub, 'call_1'), false);
  c.s.live.stop();
});

test('several voices at the microphone stay known when the live voice is gone, until the call ends', async () => {
  const c = await call(true);
  assert.equal(severalVoices(c.s.hub, 'call_1'), false);
  for (const turn of TALK) await c.say(turn);
  assert.equal(severalVoices(c.s.hub, 'call_1'), true);
  c.sink.closed();
  await c.s.flush();
  assert.equal(severalVoices(c.s.hub, 'call_1'), true, 'dictation hears the same people');
  c.s.log.end(c.s.call, 'call_1');
  await c.s.flush();
  assert.equal(severalVoices(c.s.hub, 'call_1'), false);
  c.s.live.stop();
});

test('the call\'s end lets go of its turns: no timer and no further question', async () => {
  const c = await call(true);
  for (const turn of TALK.slice(0, 2)) await c.say(turn);
  c.sink.heard(c.text(), 'person-mic');
  c.s.log.end(c.s.call, 'call_1');
  await c.s.flush();
  c.s.timers.advance(60_000);
  await c.s.flush();
  const asked = c.asks.length;
  assert.deepEqual(takeMicTurn(c.s.hub, 'call_1', { began: 900, ended: 100, whole: true, pcm: Uint8Array.of(1, 1) }), { more: false });
  c.s.timers.advance(300_000);
  await tick();
  assert.equal(c.asks.length, asked);
  assert.equal(c.s.timers.count(), 0);
  c.s.live.stop();
});

test('5.1.22: a call that ends in the middle of a turn asks once more who spoke; one that ends with the removal of its PC asks no model', async () => {
  for (const removed of [false, true]) {
    const c = await call(true);
    for (const turn of TALK.slice(0, 2)) await c.say(turn);
    takeMicTurn(c.s.hub, 'call_1', { began: 900, ended: 100, whole: true, pcm: Uint8Array.of(1, 3) });
    const before = c.asks.length;
    if (removed) {
      new DevicesRepo(c.s.services.db).upsert({ id: 'pc', name: 'Laptop', kind: 'pc', role: 'home', fingerprint: 'fp', publicKey: 'key_pc', addresses: [], caps: {}, status: 'online', self: true } as DeviceRecord);
      setRemovedHere(c.s.services.db, { key: 'key_pc', at: 1, by: 'key_other' }, 1);
    }
    c.s.log.end(c.s.call, 'call_1');
    await c.s.flush();
    c.s.timers.advance(60_000);
    await c.s.flush();
    assert.equal(c.asks.length > before, !removed, `removed: ${removed}`);
    c.s.live.stop();
  }
});

test('a voice that labels its lines itself (gpt-realtime\'s socket) needs no turns', () => {
  const s = liveSetup();
  s.startCall();
  s.hub.attachVoice('call_1', { ...fakeSession(), transport: 'socket' }, { ...VOICE, transport: 'socket' });
  assert.deepEqual(takeMicTurn(s.hub, 'call_1', { began: 900, ended: 100, whole: true, pcm: Uint8Array.of(1, 1) }), { more: false });
  s.live.stop();
});

test('calls.micTurn: only the device that holds the call\'s sound; without a live call no more turns are wanted', async (t) => {
  const table = s1Table();
  callsVoice(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  wireVoice(f.services, { log: { onEnd: () => () => undefined, onStart: () => () => undefined } } as never);
  t.after(() => stopVoice(f.services));
  const asked: unknown[] = [];
  let holds = true;
  voiceCallsOf(f.services)!.relayed = (callId, _leg, events) => { asked.push([callId, events]); if (!holds) throw new Error('not this device'); };
  const client = new TestClient(f.server, OWNER);
  const params = { callId: 'call_1', beganMs: 2_000, endedMs: 700, whole: true, dataBase64: Buffer.from(Uint8Array.of(1, 1, 1)).toString('base64') };
  assert.deepEqual(await client.call('calls.micTurn', params), { more: false });
  assert.deepEqual(asked, [['call_1', []]]);

  const s = liveSetup();
  setLive(f.services, s.live);
  const entry = s.startCall();
  s.hub.attachVoice('call_1', fakeSession(), VOICE);
  assert.equal(entry.state.voice?.transport, 'webrtc');
  assert.deepEqual(await client.call('calls.micTurn', params), { more: true });
  await assert.rejects(client.call('calls.micTurn', { ...params, beganMs: 700 }), /beganMs/, 'a turn begins before it ends');
  holds = false;
  await assert.rejects(client.call('calls.micTurn', params));
  holds = true;
  await assert.rejects(client.call('calls.micTurn', { ...params, dataBase64: 'A'.repeat(MIC_TURN_MAX + 4) }), 'too long a turn');
  s.live.stop();
});
