// A stop whose transcript comes late (23.12.2026): the voice says "Gestoppt." while the words that caused it are still being
// transcribed, whole or in part. Each engine's own event order (codex-live and GPT-Live over the sideband, OpenAI Realtime,
// Gemini Live) runs here into the real hub, bridge and dispatcher with a fake turn executor: the rest of the stop's own
// sentence stays a line of the call and wakes nobody, and the person's next words wake the agent at once – in every order, for
// an agent that never wakes again is worse than one that wakes too early.
// Owns: these assertions only. Never: a real provider.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UTTERANCE_QUIET_MS } from '../../../src/runtime/calls/live/bridge.ts';
import { CODEX_LIVE_MODEL, LiveSideband, type LiveRoute } from '../../../src/runtime/calls/voice/live-webrtc.ts';
import { createSocketVoice } from '../../../src/runtime/calls/voice/socket-voice.ts';
import type { LiveVoiceConfig } from '../../../src/shared/model/call-live.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { fakeConnect, pcm } from './fake-socket.ts';
import { VOICE, fakeSession, liveSetup } from './live-fixture.ts';

const STOP = 'Stopp, hör auf damit';
const NEXT = 'Nimm lieber den Server';

/** A call with a voice while Ava works on a task elsewhere; `woken`: how often she was started, once the call is quiet. */
async function working() {
  const s = liveSetup();
  s.startCall();
  const sink = s.hub.attachVoice('call_1', fakeSession(), VOICE);
  s.tasks.create({ conversationId: s.work, title: 'Build the release', assigneeId: 'ag_ava', createdBy: 'human' });
  await s.flush();
  const run = s.executor.last();
  assert.equal(run.done, false);
  const woken = async (ms = UTTERANCE_QUIET_MS) => { await s.flush(); s.timers.advance(ms); await s.flush(); return s.executor.calls.length; };
  return {
    sink, woken,
    heard: () => s.hub.entry('call_1')!.lines.filter((line) => line.who === 'person').map((line) => line.text),
    /** The stop ended her work, and what came with it started nothing, however long the call is quiet. */
    stopped: async () => { await s.flush(); assert.equal(run.done, true, 'stopped'); assert.equal(await woken(60_000), 1, "the stop's own words wake nobody"); },
    /** The next words woke her, by themselves; she reads these. */
    wokenWith: async (...texts: string[]) => {
      assert.equal(await woken(), 2, 'their next words wake her at once');
      const read = s.executor.last().request.notes.map((note) => note.text).join('\n');
      for (const text of texts) assert.ok(read.includes(text), `she reads "${text}"`);
    },
  };
}

// ------------------------------------------------------------------ the Live sideband, both dialects

async function sideband(dialect: LiveRoute['dialect']) {
  const call = await working();
  const { connect, last } = fakeConnect();
  const waits: Array<() => void> = [];
  const later = (_ms: number, run: () => void) => { waits.push(run); return { stop: () => {} }; };
  const session = new LiveSideband({ route: { engine: dialect === 'codex' ? 'codex-live' : 'gpt-live', dialect, model: CODEX_LIVE_MODEL, headers: {}, secrets: [] }, callId: 'rtc_1', events: call.sink, connect, instructions: 'I am Ava.', later });
  last().emit('open');
  const send = (event: Record<string, unknown>) => last().message(event);
  const at = (ms?: number) => (ms === undefined ? {} : { start_ms: ms, end_ms: ms + 200 });
  return {
    ...call, session,
    hears: (delta: string, ms?: number) => send({ type: 'session.input_transcript.delta', delta, ...at(ms) }),
    speaks: (delta: string, ms?: number) => send({ type: 'session.output_transcript.delta', delta, ...at(ms) }),
    begins: (role: string) => send({ type: 'session.turn.created', turn: { role } }),
    done: (role: string, transcript: string) => send({ type: 'session.turn.done', turn: { role, transcript } }),
    redial: () => { last().emit('close', 1006, ''); for (const run of waits.splice(0)) run(); last().emit('open'); },
  };
}

test('codex-live: the whole stop sentence is transcribed after "Gestoppt."; the next sentence right behind it wakes her', async () => {
  const c = await sideband('codex');
  c.begins('assistant');
  c.speaks('Gestoppt.');
  c.done('assistant', 'Gestoppt.');
  c.hears(STOP);
  c.done('user', `${STOP}.`);
  await c.stopped();
  assert.deepEqual(c.heard(), [`${STOP}.`], 'it is a line of the call');
  c.hears(NEXT);
  c.done('user', `${NEXT}.`);
  await c.wokenWith(STOP, NEXT);
  c.session.close();
});

test('codex-live: the voice answers in the middle of the stop sentence, its rest comes at turn.done', async () => {
  const c = await sideband('codex');
  c.begins('user');
  c.hears('Stopp,');
  c.begins('assistant');
  c.speaks('Gestoppt.');
  c.hears(' hör auf');
  c.speaks(' Ava ist still.');
  c.hears(' damit');
  c.done('user', `${STOP}.`);
  c.done('assistant', 'Gestoppt. Ava ist still.');
  c.done('user', '.'); // Live splits a turn: the stray end of it
  await c.stopped();
  assert.deepEqual(c.heard(), ['Stopp,', 'hör auf', 'damit']);
  c.hears(NEXT);
  c.done('user', `${NEXT}.`);
  await c.wokenWith('hör auf', 'damit', NEXT);
  c.session.close();
});

test('codex-live: no pause between the late rest and the next sentence, which falls into the voice\'s answer', async () => {
  const c = await sideband('codex');
  c.hears('Stopp,');
  c.begins('assistant');
  c.speaks('Gestoppt.');
  c.hears(' hör auf damit');
  c.done('user', `${STOP}.`);
  c.hears(NEXT); // the voice still speaks
  c.done('user', `${NEXT}.`);
  await c.wokenWith('hör auf damit', NEXT);
  c.session.close();
});

test('codex-live: the stop was whole before the answer: whatever comes after it is new, also with its own answer first', async () => {
  for (const answered of [false, true]) {
    const c = await sideband('codex');
    c.hears(STOP);
    c.done('user', `${STOP}.`);
    c.begins('assistant');
    c.speaks('Gestoppt.');
    if (answered) { // the next sentence is transcribed late as well
      c.done('assistant', 'Gestoppt.');
      await c.stopped();
      c.begins('assistant');
      c.speaks('Mach ich.');
    }
    c.hears(NEXT);
    c.done('user', `${NEXT}.`);
    await c.wokenWith(NEXT);
    c.session.close();
  }
});

test('codex-live: two answers fall into the one stop sentence: its rest is still the stop\'s own', async () => {
  const c = await sideband('codex');
  c.hears('Stopp,');
  c.begins('assistant');
  c.speaks('Gestoppt.');
  c.done('assistant', 'Gestoppt.');
  c.begins('assistant');
  c.speaks('Ava ist still.');
  c.hears(' hör auf damit');
  c.done('user', `${STOP}.`);
  await c.stopped();
  c.hears(NEXT);
  c.done('user', `${NEXT}.`);
  await c.wokenWith('hör auf damit', NEXT);
  c.session.close();
});

test('codex-live: the voice says "Gestoppt." only in a second answer to a sentence that was whole: the next words are new', async () => {
  const c = await sideband('codex');
  c.begins('user');
  c.hears(STOP);
  c.done('user', `${STOP}.`);
  c.begins('assistant');
  c.speaks('Moment.');
  c.done('assistant', 'Moment.');
  c.begins('assistant');
  c.speaks('Gestoppt.');
  c.done('assistant', 'Gestoppt.');
  await c.stopped();
  c.begins('user');
  c.hears(NEXT);
  c.done('user', `${NEXT}.`);
  await c.wokenWith(NEXT);
  c.session.close();
});

test("codex-live: the stop's turn.done never comes: a new turn of the person, or a redial of the sideband, ends the wait for it", async () => {
  for (const missed of ['turn', 'redial']) {
    const c = await sideband('codex');
    c.begins('user');
    c.hears('Stopp');
    c.begins('assistant');
    c.speaks('Gestoppt.');
    c.done('assistant', 'Gestoppt.');
    await c.stopped();
    if (missed === 'redial') c.redial(); else c.begins('user');
    c.hears(NEXT);
    c.done('user', `${NEXT}.`);
    await c.wokenWith(NEXT);
    c.session.close();
  }
});

test('GPT-Live, which reports no turns: words said before "Gestoppt." began are the stop\'s own, by their place on the timeline', async () => {
  const c = await sideband('public');
  c.hears('Stopp,', 300);
  c.speaks('Gestoppt.', 900);
  c.hears(' hör auf damit', 700);
  c.speaks(' Ava ist still.', 1400); // only now the rest becomes a line
  await c.stopped();
  assert.deepEqual(c.heard(), ['Stopp,', 'hör auf damit']);
  c.hears(NEXT, 3000);
  c.speaks('Mach ich.', 4000);
  await c.wokenWith('hör auf damit', NEXT);
  c.session.close();
});

test('GPT-Live: a late rest with the next sentence right behind it wakes her; so do the next words that are late themselves', async () => {
  const glued = await sideband('public');
  glued.speaks('Gestoppt.', 900);
  glued.hears(STOP, 300);
  glued.hears(` ${NEXT}`, 1500);
  glued.speaks('Mach ich.', 2500);
  await glued.wokenWith(STOP, NEXT);
  glued.session.close();
  const late = await sideband('public');
  late.hears(STOP, 300);
  late.speaks('Gestoppt.', 900);
  late.hears('.', 950);
  late.speaks('Mach ich.', 3000);
  late.hears(NEXT, 2000);
  late.speaks(' Auf dem Server.', 3600);
  await late.wokenWith(NEXT);
  late.session.close();
});

test('GPT-Live without a timeline: nothing counts as late, so the next words always wake her', async () => {
  const c = await sideband('public');
  c.hears('Stopp');
  c.speaks('Gestoppt.');
  await c.stopped();
  c.hears(NEXT);
  c.speaks('Mach ich.');
  await c.wokenWith(NEXT);
  c.session.close();
});

// ------------------------------------------------------------------ the socket engines

const account = (provider: string): Account => ({ id: `acc_${provider}`, provider, label: `${provider} key`, auth: 'api_key', state: 'ok', priority: 1, enabled: true, detected: false, createdAt: 0 }) as unknown as Account;

async function socketVoice(engine: 'gpt-realtime' | 'gemini-live') {
  const call = await working();
  const wire = fakeConnect();
  const config: LiveVoiceConfig = { engine, model: engine === 'gpt-realtime' ? 'gpt-realtime-2.1' : 'gemini-4-live', instructions: 'I am Ava.', context: '', history: [], tools: false };
  const opening = createSocketVoice({ engine, account: account(engine === 'gpt-realtime' ? 'openai' : 'google'), key: 'k', connect: wire.connect }).open(config, call.sink, {});
  wire.last().emit('open');
  wire.last().message(engine === 'gpt-realtime' ? { type: 'session.created' } : { setupComplete: {} });
  const { session } = await opening;
  return { ...call, session, send: (event: Record<string, unknown>) => wire.last().message(event) };
}

async function openAi() {
  const c = await socketVoice('gpt-realtime');
  return {
    ...c,
    committed: (item: string) => c.send({ type: 'input_audio_buffer.committed', item_id: item }),
    transcribed: (item: string, transcript: string) => c.send({ type: 'conversation.item.input_audio_transcription.completed', item_id: item, transcript }),
    begins: () => c.send({ type: 'response.created' }),
    ends: (transcript?: string) => { if (transcript) c.send({ type: 'response.output_audio_transcript.done', transcript }); c.send({ type: 'response.done' }); },
  };
}

test('OpenAI Realtime: the transcript of the stop completes after the answer to it; the next one wakes her, late or not', async () => {
  for (const late of [false, true]) {
    const c = await openAi();
    c.committed('i1');
    c.begins();
    c.ends('Gestoppt.');
    c.transcribed('i1', STOP);
    await c.stopped();
    assert.deepEqual(c.heard(), [STOP]);
    c.committed('i2');
    if (late) { c.begins(); c.ends('Mach ich.'); }
    c.transcribed('i2', NEXT);
    await c.wokenWith(STOP, NEXT);
    c.session.close();
  }
});

test('OpenAI Realtime: a stop cut into two utterances, both transcribed after "Gestoppt."; the next one overtakes them', async () => {
  const c = await openAi();
  c.committed('i1');
  c.begins();
  c.send({ type: 'input_audio_buffer.speech_started' }); // they talk on: this answer is cancelled
  c.ends();
  c.committed('i2');
  c.begins();
  c.ends('Gestoppt.');
  c.transcribed('i2', 'hör auf damit');
  await c.stopped();
  c.committed('i3');
  c.transcribed('i3', NEXT);
  c.transcribed('i1', 'Stopp,');
  await c.wokenWith('hör auf damit', NEXT);
  c.session.close();
});

test('OpenAI Realtime: an utterance the server never announced counts as new', async () => {
  const c = await openAi();
  c.committed('i1');
  c.transcribed('i1', STOP);
  c.begins();
  c.ends('Gestoppt.');
  await c.stopped();
  c.transcribed('i2', NEXT);
  await c.wokenWith(NEXT);
  c.session.close();
});

test('Gemini Live: late words fall before the stop, or wait for the next words and go out with them', async () => {
  const c = await socketVoice('gemini-live');
  const speaks = (text: string) => {
    c.send({ serverContent: { modelTurn: { parts: [{ inlineData: { data: Buffer.from(pcm(2)).toString('base64') } }] } } });
    c.send({ serverContent: { outputTranscription: { text } } });
  };
  const hears = (text: string) => c.send({ serverContent: { inputTranscription: { text } } });
  speaks('Gestoppt.');
  hears('Stopp, ');
  c.send({ serverContent: { turnComplete: true } }); // the voice's "Gestoppt." is known only now
  hears('hör auf damit. ');
  await c.stopped();
  assert.deepEqual(c.heard(), ['Stopp,']);
  hears(NEXT);
  speaks('Mach ich.');
  await c.wokenWith(`hör auf damit. ${NEXT}`);
  c.session.close();
});
