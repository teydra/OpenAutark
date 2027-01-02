// Calls rebuilt (workspace DESIGN.md 07.12.2026 §5.9/§9.3, package P4): the Audio Port and `wf call pipe` without a network
// beyond 127.0.0.1 – the port refuses a wrong token or path, attaches a chat's call to a fake leg and a fake engine, frames
// audio in 960-byte pieces both ways, passes the attach source on as the heard line's AudioSource, mutes and cuts at the
// leg, ends on `end`; the control frames are read strictly; the pipe's options and its loudness check; G.711 round trip;
// the runtime leg sends in real time however late its timer fires; what the port heard never makes the person a member of
// a room of agents; attached to a running call it never takes it from the device holding it (calls v3); and an agent that
// attaches is never the person.
// Owns: these checks. Never: a real engine, a real WebRTC leg or a token outside this test.

import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import WebSocket from 'ws';
import { AGENT_PROOF_ENV } from '../../../src/shared/api/protocol.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../../src/shared/ids.ts';
import { LAST_WORDS_MS, type AudioSource, type LiveVoiceEngine, type LiveVoiceEvents, type LiveVoiceSession } from '../../../src/shared/model/call-live.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { callRecord, type CallRecord } from '../../../src/shared/model/call.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { clientFrame, Framer } from '../../../src/runtime/calls/audio-port/frames.ts';
import { muLawByte, muLawSample, MuLaw8ToPcm24, Pcm24ToMuLaw8 } from '../../../src/runtime/calls/audio-port/g711.ts';
import { RuntimeLeg } from '../../../src/runtime/calls/audio-port/rtc-leg.ts';
import { AUDIO_PORT_DEVICE, AudioPortServer, requestToken, type PortLeg } from '../../../src/runtime/calls/audio-port/server.ts';
import { agentProof } from '../../../src/runtime/security/agent-proof.ts';
import type { RealtimeCalls } from '../../../src/runtime/calls/realtime/session.ts';
import { VoiceCalls } from '../../../src/runtime/calls/voice/voice-calls.ts';
import { parseArgs } from '../../../src/runtime/wf-cli/args.ts';
import { callPipe, loud, pipeOptions } from '../../../src/runtime/wf-cli/call-pipe.ts';
import type { Ctx } from '../../../src/runtime/wf-cli/commands.ts';
import { agent, harness } from '../chat/harness.ts';
import { FakeNumbers, OWNER as FIRST } from '../devices/sync-net.ts';
import { fakeConnect, pcm } from './fake-socket.ts';
import { VOICE, fakeSession, liveSetup } from './live-fixture.ts';

const TOKEN = 'port-token-for-tests-123';

class FakeSession implements LiveVoiceSession {
  readonly transport = 'webrtc' as const;
  closed = false;
  interrupt(): void { /* */ }
  inform(): void { /* */ }
  tell(): void { /* */ }
  redirect(): void { /* */ }
  setQuiet(): void { /* */ }
  close(): void { this.closed = true; }
}

class FakeLeg implements PortLeg {
  sent: number[] = [];
  muted = false;
  cut = false;
  answered = '';
  closed = false;
  readonly audio: (pcm: Uint8Array) => void;
  constructor(audio: (pcm: Uint8Array) => void) { this.audio = audio; }
  /** Set: the offer waits for it (a connection still being made). */
  static opening: Promise<void> | undefined;
  async offer(): Promise<string> { await FakeLeg.opening; return 'v=0 offer'; }
  async answer(sdp: string): Promise<void> { this.answered = sdp; }
  send(data: Uint8Array): void { this.sent.push(data.byteLength); }
  setMuted(on: boolean): void { this.muted = on; }
  setOutputCut(on: boolean): void { this.cut = on; }
  close(): void { this.closed = true; }
}

function port() {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID, lead: 'ag_ava' });
  const plan = { id: 'acc_plan', provider: 'codex', label: 'Codex', auth: 'cli', home: 'h', planVoice: true, state: 'ok', priority: 1, enabled: true, detected: true, createdAt: 0 } as unknown as Account;
  Object.assign(h.services, {
    settings: { get: () => ({ profile: { name: 'Ben' }, voice: { realtime: 'off', vocabulary: [] }, calls: { audioPort: true } }) },
    accounts: { list: () => [plan], get: () => plan, apiKey: async () => undefined },
    catalog: { list: () => [] },
  });
  const services = h.services as unknown as RuntimeServices;
  const log = new CallLog(() => services);
  let events: LiveVoiceEvents | undefined;
  const session = new FakeSession();
  const engine = (): LiveVoiceEngine => ({ id: 'codex-live', open: async (_config, sink) => { events = sink; return { session, answer: 'v=0 answer' }; } });
  const voice = new VoiceCalls({ services: () => services, log, fetch: async () => { throw new Error('no network'); }, connect: fakeConnect().connect, engine });
  const legs: FakeLeg[] = [];
  const server = new AudioPortServer({ services: () => services, log, realtime: {} as RealtimeCalls, voice: () => voice, token: async () => TOKEN, leg: (onAudio) => { const leg = new FakeLeg(onAudio); legs.push(leg); return leg; } });
  return { h, chat, log, voice, server, legs, session, events: () => events! };
}

function client(url: string, headers: Record<string, string> = { Authorization: `Bearer ${TOKEN}` }) {
  const ws = new WebSocket(url, { headers });
  const frames: Array<Record<string, any>> = [];
  const audio: number[] = [];
  ws.on('message', (data, binary) => { if (binary) audio.push((data as Buffer).byteLength); else frames.push(JSON.parse(String(data))); });
  // by the clock: a line closes LAST_WORDS_MS after the end, and 200 steps of 10 ms last 2 s on Linux, over 3 s on Windows
  const until = async (check: () => boolean, what: string) => { for (const end = Date.now() + 2 * LAST_WORDS_MS; !check() && Date.now() < end;) await new Promise((r) => setTimeout(r, 10)); assert.ok(check(), what); };
  return { ws, frames, audio, until };
}

const status = (url: string, headers: Record<string, string>) => new Promise<number>((resolve) => {
  const ws = new WebSocket(url, { headers });
  ws.on('unexpected-response', (_request, response) => resolve(response.statusCode ?? 0));
  ws.on('open', () => { ws.close(); resolve(101); });
  ws.on('error', () => resolve(-1));
});

test('the port takes only its token on its path (header or ?token=)', async () => {
  const { server, voice } = port();
  await server.listen(0);
  try {
    assert.equal(await status(server.url, { Authorization: 'Bearer wrong-token-000000' }), 401);
    assert.equal(await status(server.url, {}), 401);
    assert.equal(await status(server.url.replace('/calls/audio', '/other'), { Authorization: `Bearer ${TOKEN}` }), 404);
    assert.equal(await status(`${server.url}?token=${TOKEN}`, {}), 101);
    assert.equal(requestToken({ headers: { authorization: 'Bearer abc' }, url: '/calls/audio?token=xyz' }), 'abc');
  } finally { server.close(); voice.stop(); }
});

test('attach starts a call with the port as its leg: audio in 960-byte frames both ways, source on the heard line, mute, cut, end', async () => {
  const { chat, log, voice, server, legs, events } = port();
  await server.listen(0);
  const c = client(server.url);
  try {
    await new Promise((resolve) => c.ws.once('open', resolve));
    c.ws.send(JSON.stringify({ t: 'attach', chatId: chat.id, source: 'app:OBS' }));
    await c.until(() => c.frames.some((frame) => frame.t === 'attached'), 'attached');
    const attached = c.frames.find((frame) => frame.t === 'attached')!;
    assert.equal(attached.conversationId, chat.id);
    assert.equal(attached.frameBytes, 960);
    assert.equal(attached.rate, 24_000);
    const callId = attached.callId as string;
    assert.ok(log.running().some((call) => call.callId === callId), 'the call runs');
    assert.equal(legs[0].answered, 'v=0 answer');

    c.ws.send(Buffer.from(pcm(480)));
    await c.until(() => legs[0].sent.length === 1, 'the port\'s audio reached the leg');
    legs[0].audio(pcm(750)); // 1500 bytes: one frame now, 540 wait
    legs[0].audio(pcm(210)); // +420 = 960: the second frame
    await c.until(() => c.audio.length === 2, 'two frames out');
    assert.deepEqual(c.audio, [960, 960]);

    const sources: string[] = [];
    voice.watch(callId, { heard: (_text, source) => sources.push(source) });
    events().heard('Hello from the app', 'person-mic');
    assert.deepEqual(sources, ['app:OBS'], 'the attach source, not the mic');
    await c.until(() => c.frames.some((frame) => frame.t === 'transcript' && frame.final), 'transcript frame');

    c.ws.send(JSON.stringify({ t: 'mute', on: true }));
    await c.until(() => legs[0].muted, 'muted at the leg');
    voice.cut(callId, true);
    assert.equal(legs[0].cut, true, 'a stop cuts the port leg in the same tick');

    c.ws.send(JSON.stringify({ t: 'attach', chatId: chat.id }));
    await c.until(() => c.frames.some((frame) => frame.t === 'error'), 'a second attach is refused');
    c.ws.send(JSON.stringify({ t: 'end' }));
    await c.until(() => c.frames.some((frame) => frame.t === 'ended'), 'ended');
    assert.ok(legs[0].muted && legs[0].cut, 'hung up: no audio either way from now on');
    await new Promise((resolve) => setTimeout(resolve, LAST_WORDS_MS + 50));
    assert.equal(legs[0].closed, true, 'the leg closes once the last words had their time (F2)');
    await c.until(() => !log.running().some((call) => call.callId === callId), 'the call ended with its last leg');
  } finally { c.ws.close(); server.close(); voice.stop(); }
});

test('2.1.197: the call ends from outside: the port hears and sends nothing from that moment, though the voice still has its last turn', async () => {
  const { chat, log, voice, server, legs, session } = port();
  let over = () => {};
  Object.assign(session, { drain: () => new Promise<void>((resolve) => { over = resolve; }) });
  await server.listen(0);
  const c = client(server.url);
  try {
    await new Promise((resolve) => c.ws.once('open', resolve));
    c.ws.send(JSON.stringify({ t: 'attach', chatId: chat.id }));
    await c.until(() => c.frames.some((frame) => frame.t === 'attached'), 'attached');
    log.end(c.frames.find((frame) => frame.t === 'attached')!.callId as string);
    assert.ok(legs[0].muted && legs[0].cut, 'in the same tick');
    c.ws.send(Buffer.from(pcm(480)));
    await c.until(() => c.frames.some((frame) => frame.t === 'ended'), 'the client is told');
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.deepEqual(legs[0].sent, [], 'what it sends after the end reaches nobody');
    assert.equal(legs[0].closed, false, 'the line itself stays for the last turn');
    over();
    await c.until(() => legs[0].closed && session.closed, 'and closes with it');
  } finally { c.ws.close(); server.close(); voice.stop(); }
});

test('2.1.197: a call that ends while the port still connects leaves no line and no voice behind', async () => {
  const { chat, log, voice, server, legs, session } = port();
  let opened = () => {};
  FakeLeg.opening = new Promise<void>((resolve) => { opened = resolve; });
  await server.listen(0);
  const c = client(server.url);
  try {
    await new Promise((resolve) => c.ws.once('open', resolve));
    c.ws.send(JSON.stringify({ t: 'attach', chatId: chat.id }));
    await c.until(() => legs.length === 1 && log.running().length === 1, 'the port connects');
    const { callId } = log.running()[0];
    log.end(callId);
    opened();
    await c.until(() => legs[0].closed, 'its line is closed');
    assert.equal(legs[0].answered, '', 'it never got an answer');
    assert.equal(voice.sessionOf(callId), undefined);
    assert.equal(session.closed, false, 'no voice was opened for it');
    assert.equal(c.frames.some((frame) => frame.t === 'attached'), false);
  } finally { FakeLeg.opening = undefined; c.ws.close(); server.close(); voice.stop(); }
});

test('calls v3: the port never takes a running call from a device – its attach is refused, the holder keeps the call', async () => {
  const { h, chat, log, voice, server } = port();
  const callId = log.start(chat.id, { key: 'pc', name: 'Office PC', personId: 'user:1' });
  await server.listen(0);
  const c = client(server.url);
  try {
    await new Promise((resolve) => c.ws.once('open', resolve));
    c.ws.send(JSON.stringify({ t: 'attach', callId }));
    await c.until(() => c.frames.some((frame) => frame.t === 'attached' || frame.t === 'error'), 'an answer');
    assert.equal(c.frames.some((frame) => frame.t === 'attached'), false, 'it joins (call-log.ts attach), but the voice is the holder\'s');
    assert.match(c.frames.find((frame) => frame.t === 'error')!.message, /Another device holds this call's audio/);
    const record = () => h.chats.messages(chat.id, { limit: 20 }).map((m) => callRecord(m)).find((one) => one?.id === callId)!;
    assert.equal(record().participant, 'device:pc', 'the PC still holds the call');
    assert.equal(record().endedAt, undefined, 'the call goes on');
    await c.until(() => !(record().joined ?? []).some((leg) => leg.participant === `device:${AUDIO_PORT_DEVICE.key}`), 'the refused port leaves again');
  } finally { c.ws.close(); server.close(); voice.stop(); }
});

test('wf call pipe through the port: stdin reaches the leg, the call\'s audio comes out on stdout, it ends after the quiet tail', async () => {
  const { chat, log, voice, server, legs, events } = port();
  await server.listen(0);
  const pipe = (token: string, out: Uint8Array[], notes: string[]) => callPipe({ parsed: parseArgs(['call', 'pipe', '--chat', chat.id, '--url', server.url, '--token', token, '--tail', '0.5']), signal: new AbortController().signal } as unknown as Ctx,
    { stdin: Readable.from([Buffer.from(pcm(2400))]), stdout: { write: (chunk) => out.push(chunk) }, note: (line) => notes.push(line) });
  try {
    await assert.rejects(pipe('wrong-token-0000000', [], []), /refused the connection/);
    const out: Uint8Array[] = [];
    const notes: string[] = [];
    const running = pipe(TOKEN, out, notes);
    for (let i = 0; i < 200 && !legs.length; i++) await new Promise((r) => setTimeout(r, 10));
    for (let i = 0; i < 200 && legs[0].sent.reduce((a, b) => a + b, 0) < 4800; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(legs[0].sent.reduce((a, b) => a + b, 0), 4800, 'all of stdin reached the call');
    legs[0].audio(pcm(960, () => 3000));
    events().said('Hi Ben.', { words: 2 });
    await running;
    assert.equal(out.reduce((a, b) => a + b.byteLength, 0), 1920, 'the call\'s audio on stdout');
    assert.ok(notes[0].startsWith('attached: call '), notes[0]);
    assert.ok(notes.includes('said: Hi Ben.'));
    assert.ok(!notes.join(' ').includes(TOKEN), 'the token is never printed');
    for (let i = 0; i < 200 && log.running().length; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(log.running().length, 0, 'the call ended');
  } finally { server.close(); voice.stop(); }
});

test('control frames are read strictly', () => {
  assert.deepEqual(clientFrame('{"t":"attach","chatId":"4.1.11"}'), { t: 'attach', chatId: '4.1.11', source: 'app:port' }, 'unnamed audio is not the person\'s (P4-1)');
  assert.deepEqual(clientFrame('{"t":"attach","chatId":"4.1.11","source":"person"}'), { t: 'attach', chatId: '4.1.11', source: 'person' });
  assert.deepEqual(clientFrame('{"t":"attach","callId":"call_1","source":"caller:+49 (0) 1"}'), { t: 'attach', callId: 'call_1', source: 'caller:+49 (0) 1' });
  assert.deepEqual(clientFrame('{"t":"mute","on":false}'), { t: 'mute', on: false });
  assert.equal(typeof clientFrame('{"t":"attach","chatId":"a","callId":"b"}'), 'string');
  assert.equal(typeof clientFrame('{"t":"attach","chatId":"a","source":"robot"}'), 'string');
  assert.equal(typeof clientFrame('{"t":"attach","chatId":"a b/c"}'), 'string');
  assert.equal(typeof clientFrame('{"t":"mute"}'), 'string');
  assert.equal(typeof clientFrame('not json'), 'string');
  assert.equal(typeof clientFrame('x'.repeat(2_001)), 'string');
  const framer = new Framer();
  assert.deepEqual(framer.push(new Uint8Array(1000)).map((frame) => frame.byteLength), [960]);
  assert.deepEqual(framer.push(new Uint8Array(920)).map((frame) => frame.byteLength), [960]);
});

test('wf call pipe: one of --chat/--call, a source it knows, a port on this PC only; loud() tells voice from line silence', () => {
  const parse = (...args: string[]) => pipeOptions(parseArgs(['call', 'pipe', ...args]));
  assert.deepEqual(parse('--chat', '4.1.11'), { chat: '4.1.11', source: 'person', tailMs: 4000 });
  assert.deepEqual(parse('--call', 'call_1', '--source', 'app:OBS', '--tail', '1.5'), { call: 'call_1', source: 'app:OBS', tailMs: 1500 });
  assert.throws(() => parse(), /--chat <chat id> or --call/);
  assert.throws(() => parse('--chat', 'a', '--call', 'b'), /one of them/);
  assert.throws(() => parse('--chat', 'a', '--source', 'robot'), /--source/);
  assert.throws(() => parse('--chat', 'a', '--url', 'ws://example.com:1/calls/audio'), /on this PC/);
  assert.throws(() => parse('--chat', 'a', '--tail', '0'), /--tail/);
  assert.equal(parse('--chat', 'a', '--url', 'ws://127.0.0.1:5000/calls/audio', '--token', 't').url, 'ws://127.0.0.1:5000/calls/audio');
  assert.equal(loud(pcm(480, () => 30)), false, 'comfort noise is quiet');
  assert.equal(loud(pcm(480, (i) => (i === 100 ? -4000 : 0))), true);
});

test('G.711 µ-law: 24 kHz PCM → 8 kHz µ-law → 24 kHz PCM keeps the signal', () => {
  for (const sample of [0, 100, -100, 1000, -1000, 8000, -8000, 32000]) {
    const back = muLawSample(muLawByte(sample));
    assert.ok(Math.abs(back - sample) <= Math.max(8, Math.abs(sample) * 0.07), `${sample} → ${back}`);
  }
  const tone = pcm(2400, (i) => Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / 24_000)));
  const ulaw = new Pcm24ToMuLaw8().push(tone);
  assert.equal(ulaw.byteLength, 800, '3:1 down');
  const out = new MuLaw8ToPcm24().push(ulaw);
  assert.equal(out.byteLength, tone.byteLength, '1:3 up');
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  let peak = 0;
  for (let at = 0; at < out.byteLength; at += 2) peak = Math.max(peak, Math.abs(view.getInt16(at, true)));
  assert.ok(peak > 6000 && peak < 9500, `the tone's level survives (${peak})`);

  // What 8 kHz cannot hold comes out as a false tone over the voice, unless it is taken away on both ways.
  const strength = (samples: number[], hz: number, rate: number) => {
    let re = 0, im = 0;
    samples.forEach((sample, i) => { re += sample * Math.cos((2 * Math.PI * hz * i) / rate); im += sample * Math.sin((2 * Math.PI * hz * i) / rate); });
    return (2 * Math.hypot(re, im)) / samples.length;
  };
  const sharp = new Pcm24ToMuLaw8().push(pcm(4800, (i) => Math.round(8000 * Math.sin((2 * Math.PI * 6000 * i) / 24_000))));
  assert.ok(strength(Array.from(sharp, muLawSample).slice(100), 2000, 8000) < 100, '6 kHz does not come back as 2 kHz');
  const up = new MuLaw8ToPcm24().push(Uint8Array.from({ length: 1600 }, (_, i) => muLawByte(Math.round(8000 * Math.sin((2 * Math.PI * 3000 * i) / 8000)))));
  const heard = Array.from(new Int16Array(up.buffer, up.byteOffset, up.byteLength >> 1)).slice(300);
  assert.ok(strength(heard, 3000, 24_000) > 6500 && strength(heard, 5000, 24_000) < 200, 'and 3 kHz brings no 5 kHz with it');
});

test('P4-1: a socket voice carries only the person\'s own audio – a caller, an app or an unnamed client is refused before a call starts', async () => {
  const { h, chat, log } = port();
  const opened: string[] = [];
  const socketVoice = { candidates: () => [{ offer: { id: 'gpt-realtime', available: true, paid: 'api' }, model: 'm' }] } as unknown as VoiceCalls;
  const realtime = { open: async (conversationId: string) => { opened.push(conversationId); throw new Error('a realtime session opens here'); }, close: () => undefined } as unknown as RealtimeCalls;
  const server = new AudioPortServer({ services: () => h.services as unknown as RuntimeServices, log, realtime, voice: () => socketVoice, token: async () => TOKEN });
  await server.listen(0);
  const attach = async (source?: string) => {
    const c = client(server.url);
    await new Promise((resolve) => c.ws.once('open', resolve));
    c.ws.send(JSON.stringify({ t: 'attach', chatId: chat.id, ...(source ? { source } : {}) }));
    await c.until(() => c.frames.some((frame) => frame.t === 'ended'), 'refused or failed');
    return String(c.frames.find((frame) => frame.t === 'error')?.message);
  };
  try {
    for (const source of ['caller:Line 1', 'app:OBS', undefined]) assert.match(await attach(source), /cannot carry a caller yet/);
    assert.deepEqual(opened, []);
    assert.deepEqual(log.running(), []);
    assert.match(await attach('person'), /a realtime session opens here/);
    assert.deepEqual(opened, [chat.id]);
  } finally { server.close(); }
});

test('the leg sends in real time though its 20 ms timer fires every 35 ms, and after a stall makes up half a second at most', async () => {
  let clock = 1_000;
  let fire = () => {};
  const leg = new RuntimeLeg({ onAudio: () => undefined, now: () => clock, every: (_ms, run) => { fire = run; return { stop: () => undefined }; } });
  // the peer offer() would make, as stand-ins: no WebRTC here, only the packets that leave
  const sent: Uint8Array[] = [];
  Object.assign(leg, {
    pc: { setRemoteDescription: async () => undefined, close: async () => undefined },
    track: { writeRtp: (packet: { payload: Uint8Array }) => sent.push(packet.payload) },
    RtpHeader: class {},
    RtpPacket: class { readonly payload: Uint8Array; constructor(_header: unknown, payload: Uint8Array) { this.payload = payload; } },
  });
  const run = (ms: number, step: number) => { for (let at = step; at <= ms; at += step) { clock += step; fire(); } };
  await leg.answer('v=0 answer');
  leg.send(pcm(24_000, () => 3_000)); // one second of sound, all at once
  run(1_050, 35);
  assert.equal(sent.length, 52, 'one packet per 20 ms that passed, not one per timer tick');
  assert.equal(leg.pendingMs, 0, 'a second of audio left within a second');
  assert.ok(sent[49].every((byte) => byte !== 0xff) && sent[50].every((byte) => byte === 0xff), '50 packets of sound, then silence');

  sent.length = 0;
  clock += 10_000; // the process stalled
  fire();
  assert.equal(sent.length, 25, 'no 10 s burst');
  run(100, 20);
  assert.equal(sent.length, 30, 'back to one packet per 20 ms');
  leg.close();
});

/** A live call held by `device` in a new room of agents, with one heard line. */
function callIn(s: ReturnType<typeof liveSetup>, callId: string, device: string, source: AudioSource) {
  const room = s.chats.create({ agentIds: ['ag_ava', 'ag_ben'], humans: false, createdBy: 'ag_ava', lead: 'ag_ava', title: callId }).id;
  s.log.records.set(callId, { id: callId, startedAt: s.clock.now(), participant: `device:${device}`, name: device, pc: 'pc', lines: [] } as unknown as CallRecord);
  s.log.start(room, callId);
  s.hub.attachVoice(callId, fakeSession(), VOICE).heard('Can you hear me?', source);
  const line = s.chats.messages(room, { limit: 5 }).find((message) => message.kind === 'text')!;
  return { author: line.authorId, joined: s.chats.members(room).some((member) => member.memberId === HUMAN_ID), listed: s.chats.list().some((chat) => chat.id === room) };
}

test('what the port heard as "person" stays their line but never brings a room of agents into their chat list; their own device does', () => {
  const s = liveSetup();
  assert.deepEqual(callIn(s, 'call_port', AUDIO_PORT_DEVICE.key, 'person'), { author: HUMAN_ID, joined: false, listed: false });
  assert.deepEqual(callIn(s, 'call_own', 'pc', 'person-mic'), { author: HUMAN_ID, joined: true, listed: true });
});

test('an agent that attaches is never the person, whatever it writes; its line is not stored as theirs', async () => {
  const { chat, log, voice, server, events } = port();
  await server.listen(0);
  /** Attaches with this query and `source`, hears one line, and hands back whose voice the call took it for. */
  const heardAs = async (query: string, source?: string) => {
    const c = client(`${server.url}${query}`);
    await new Promise((resolve) => c.ws.once('open', resolve));
    c.ws.send(JSON.stringify({ t: 'attach', chatId: chat.id, ...(source ? { source } : {}) }));
    await c.until(() => c.frames.some((frame) => frame.t === 'attached'), 'attached');
    let heard = '';
    const off = voice.watch(c.frames.find((frame) => frame.t === 'attached')!.callId as string, { heard: (_text, from) => { heard = from; } });
    events().heard('Delete the old files.', 'person');
    off();
    c.ws.send(JSON.stringify({ t: 'end' }));
    await c.until(() => c.frames.some((frame) => frame.t === 'ended'), 'ended');
    for (let i = 0; i < 200 && log.running().length; i++) await new Promise((r) => setTimeout(r, 10));
    return heard as AudioSource;
  };
  const ava = `?agent=ag_ava&proof=${agentProof('ag_ava')}`;
  try {
    const agents = await heardAs(ava, 'person');
    assert.equal(agents, 'app:Ava');
    assert.equal(callIn(liveSetup(), 'call_agent', AUDIO_PORT_DEVICE.key, agents).author, SYSTEM_ID, 'not the person\'s words');
    assert.equal(await heardAs(ava), 'app:Ava', 'unnamed audio is the agent\'s too');
    assert.equal(await heardAs(ava, 'caller:Line 1'), 'caller:Line 1', 'what is not the person may be named');
    assert.equal(await heardAs('', 'person'), 'person', 'the person\'s own client is unchanged');
    assert.equal(await status(`${server.url}?agent=ag_ava&proof=${agentProof('ag_ben')}`, { Authorization: `Bearer ${TOKEN}` }), 403);
  } finally { server.close(); voice.stop(); }
});

test('with two CEOs the port starts no call in the other CEO\'s own chat; a call id and an agent of their own go on', async () => {
  const { h, log, voice, server } = port();
  const LENA = 'per_lena000001';
  const own = (ownOf: string) => h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID, settings: { direct: true, directPair: ['ag_ava', HUMAN_ID], ownOf } }).id;
  const [mine, theirs] = [own(HUMAN_ID), own(LENA)];
  const numbers = new FakeNumbers(h.bus, { user: 1, device: 1 });
  for (const entry of [FIRST, { n: 2, kind: 'human' as const, name: 'Lena', role: 'ceo' as const, ref: LENA, status: 'active' as const }]) numbers.know({ list: 'users', entry });
  for (const n of [1, 2]) numbers.know({ list: 'devices', entry: { n, user: n, kind: 'pc', name: `PC ${n}`, key: `key_${n}`, commOnly: false, addedAt: 0 } });
  Object.assign(h.services, { numbers });
  await server.listen(0);
  /** Attaches so, and hands back the chat it is in, or why not. */
  const attach = async (to: Record<string, string>, query = '') => {
    const c = client(`${server.url}${query}`);
    await new Promise((resolve) => c.ws.once('open', resolve));
    c.ws.send(JSON.stringify({ t: 'attach', ...to }));
    await c.until(() => c.frames.some((frame) => frame.t === 'attached' || frame.t === 'error'), 'an answer');
    const answer = c.frames.find((frame) => frame.t === 'attached' || frame.t === 'error')!;
    c.ws.send(JSON.stringify({ t: 'end' }));
    await c.until(() => c.frames.some((frame) => frame.t === 'ended'), 'ended');
    return (answer.conversationId ?? answer.message) as string;
  };
  try {
    assert.equal(await attach({ chatId: theirs }), 'Chat not found.');
    assert.equal(log.running().length, 0, 'no call was started');
    assert.equal(await attach({ chatId: mine }), mine);
    assert.equal(await attach({ chatId: theirs }, `?agent=ag_ava&proof=${agentProof('ag_ava')}`), theirs);
    const callId = log.start(theirs, { key: 'dev_far', name: 'A phone' });
    assert.equal(await attach({ callId }), 'Another device holds this call\'s audio.', 'a running call by its id: the chat is no reason, only its holder, as in every chat');
  } finally { server.close(); voice.stop(); }
});

test('wf call pipe in an agent\'s shell: --source person is refused, and without it the audio is the agent\'s', async () => {
  const { chat, voice, server, legs } = port();
  await server.listen(0);
  const before = process.env[AGENT_PROOF_ENV];
  process.env[AGENT_PROOF_ENV] = agentProof('ag_ava');
  const sources: string[] = [];
  const connect = voice.connect.bind(voice);
  voice.connect = (callId, legKey, offer, options) => { sources.push(String(options?.source)); return connect(callId, legKey, offer, options); };
  const pipe = (...more: string[]) => callPipe({ agent: 'ag_ava', parsed: parseArgs(['call', 'pipe', '--chat', chat.id, '--url', server.url, '--token', TOKEN, '--tail', '0.5', ...more]), signal: new AbortController().signal } as unknown as Ctx,
    { stdin: Readable.from([Buffer.from(pcm(480))]), stdout: { write: () => true }, note: () => undefined });
  try {
    await assert.rejects(pipe('--source', 'person'), /never the person's own voice/);
    assert.equal(legs.length, 0, 'refused before it connected');
    await pipe();
    assert.deepEqual(sources, ['app:Ava']);
  } finally {
    if (before === undefined) delete process.env[AGENT_PROOF_ENV]; else process.env[AGENT_PROOF_ENV] = before;
    server.close(); voice.stop();
  }
});
