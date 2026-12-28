// The meeting's AI voice on a phone app call: the owner's tap or the chosen agent starts the phone's helper and joins it with
// the voice (the real voice service, a fake engine and leg, a fake adb child): sound both ways, talking again, an end nobody
// asked for, the call's end, withdrawn consent, the runtime's end, what cannot start, and what never leaves the meeting.
// Owns: these checks. Never: a real phone, engine or call.

import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import type { LiveVoiceEngine, LiveVoiceSession } from '../../../src/shared/model/call-live.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Lease } from '../../../src/runtime/system/supervisor.ts';
import type { Timers } from '../../../src/shared/flow/timers.ts';
import { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { VoiceCalls } from '../../../src/runtime/calls/voice/voice-calls.ts';
import type { PortLeg } from '../../../src/runtime/calls/audio-port/server.ts';
import type { RealtimeCalls } from '../../../src/runtime/calls/realtime/session.ts';
import { AppCallTalk } from '../../../src/runtime/calls/app/talk.ts';
import { appCallsOf, stopAppCalls } from '../../../src/runtime/calls/app/meetings.ts';
import { register as appCalls } from '../../../src/runtime/rpc/handlers/app-calls.ts';
import { incomingCall } from '../../../src/runtime/tools/builtin/app-call.ts';
import { callSay } from '../../../src/runtime/tools/builtin/call-say.ts';
import { localAgentTurn, type ToolContext } from '../../../src/runtime/tools/types.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { peopleRig, settle } from '../people/rig.ts';
import { TestClient } from '../rpc/s1-helpers.ts';
import { FakeNumbers, OWNER as FIRST_CEO } from '../devices/sync-net.ts';
import { fakeConnect } from './fake-socket.ts';
import { VOICE, fakeSession, liveSetup } from './live-fixture.ts';
import { createLive, liveHubOf, setLive } from '../../../src/runtime/calls/live/live-wiring.ts';
import { LEAVE_LINE, LEAVE_NOTE, CallLimits, IDLE_GRACE_MS, IDLE_MS } from '../../../src/runtime/calls/voice/call-limits.ts';

const WHATSAPP = 'com.whatsapp';

interface Helper { deviceId: string; command: string; stdout: PassThrough; mic: number; beats: number; closed: boolean; exit(): void }

/** The phone's adb with shell rights: every pipe is a helper that answers `says` on stderr. */
function fakePhone() {
  const phone = {
    helpers: [] as Helper[],
    says: 'ready\n',
    noAccess: undefined as string | undefined,
    async fullAccessPipe(deviceId: string, command: string): Promise<{ lease?: Lease; why?: string }> {
      if (phone.noAccess) return { why: phone.noAccess };
      const stdin = new PassThrough(), stdout = new PassThrough(), stderr = new PassThrough();
      let exit: () => void = () => undefined;
      const exited = new Promise<void>((resolve) => { exit = resolve; });
      const helper: Helper = { deviceId, command, stdout, mic: 0, beats: 0, closed: false, exit };
      stdin.on('data', (chunk: Buffer) => { if (chunk.length === 2) helper.beats++; else helper.mic += chunk.length; });
      stdin.on('finish', () => { helper.closed = true; exit(); });
      phone.helpers.push(helper);
      stderr.write(phone.says);
      const lease = { child: { stdin, stdout, stderr }, exited, touch() {}, release: async () => exit(), releaseAfter: async () => {} };
      return { lease: lease as unknown as Lease };
    },
  };
  return phone;
}

class FakeLeg implements PortLeg {
  sent = 0;
  closed = false;
  readonly audio: (pcm: Uint8Array) => void;
  constructor(audio: (pcm: Uint8Array) => void) { this.audio = audio; }
  async offer(): Promise<string> { return 'v=0 offer'; }
  async answer(): Promise<void> {}
  send(data: Uint8Array): void { this.sent += data.byteLength; }
  setMuted(): void {}
  setOutputCut(): void {}
  close(): void { this.closed = true; }
}

async function until(check: () => boolean, what: string) {
  for (const end = Date.now() + 5_000; !check() && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(check(), what);
}

async function rig(t: { after(fn: () => void): void }, options: { quietMs?: number } = {}) {
  const r = peopleRig({ modules: [appCalls] });
  const pending = new Map<number, () => void>();
  let next = 0;
  const timers: Timers = { set: (fn) => { pending.set(++next, fn); return next; }, clear: (handle) => { pending.delete(handle as number); } };
  const fire = () => { for (const [id, fn] of [...pending]) { pending.delete(id); fn(); } };
  const meetings = appCallsOf(r.services, timers);
  const services = r.services as RuntimeServices;
  const agent = r.org.require('ag_manager');
  const numbers = new FakeNumbers(r.bus, { user: 1, device: 1 }); // as in a real company: the window knows whose PC it is
  numbers.know({ list: 'users', entry: FIRST_CEO });
  numbers.know({ list: 'devices', entry: { n: 1, user: 1, kind: 'pc', name: 'PC', key: 'key_1', commOnly: false, addedAt: 0 } });
  numbers.know({ list: 'users', entry: { n: 2, kind: 'ai', name: agent.name, role: 'member', ref: agent.id, manager: 1, status: 'active' } });
  services.numbers = numbers;

  // One plan voice on the real voice service: the engine and the WebRTC leg are fakes.
  const plan = { id: 'acc_plan', provider: 'codex', label: 'Codex', auth: 'cli', home: 'h', planVoice: true, state: 'ok', priority: 1, enabled: true, detected: true, createdAt: 0 } as unknown as Account;
  const accounts: Account[] = [plan];
  Object.assign(services, { accounts: { list: () => accounts, get: () => plan, apiKey: async () => undefined }, catalog: { list: () => [] } });
  const log = new CallLog(() => services);
  const told: string[] = [];
  const configs: string[] = [];
  const sessions: Array<LiveVoiceSession & { closed: boolean }> = [];
  const engine = (): LiveVoiceEngine => ({ id: 'codex-live', open: async (config) => {
    configs.push(JSON.stringify(config));
    const session = { transport: 'webrtc' as const, closed: false, interrupt() {}, inform() {}, tell(text: string) { told.push(text); }, redirect() {}, setQuiet() {}, close() { this.closed = true; } };
    sessions.push(session);
    return { session, answer: 'v=0 answer' };
  } });
  const voice = new VoiceCalls({ services: () => services, log, fetch: async () => { throw new Error('no network'); }, connect: fakeConnect().connect, engine, hub: () => liveHubOf(services) });

  const adb = fakePhone();
  services.phones = { ...services.phones, fullAccessPipe: adb.fullAccessPipe } as RuntimeServices['phones'];
  services.devices = { ...services.devices, call: async () => ({ can: [] }) } as RuntimeServices['devices'];
  const legs: FakeLeg[] = [];
  meetings.talkThrough(new AppCallTalk({ services: () => services, log, realtime: {} as RealtimeCalls, voice: () => voice, leg: (onAudio) => { const leg = new FakeLeg(onAudio); legs.push(leg); return leg; }, seat: (callId, agentId) => liveHubOf(services)?.setRole(callId, agentId, 'in', 'start'), quietMs: options.quietMs }));
  t.after(() => { stopAppCalls(r.services); r.cleanup(); });

  new DevicesRepo(r.db).upsert({ id: 'dev_own', name: 'My phone', kind: 'phone', publicKey: 'key', fingerprint: 'dev_own', addresses: [], caps: {}, status: 'offline', self: false, pairedAt: r.clock.now(), role: 'client' } as never);
  const phone = new TestClient(r.server, { kind: 'device', deviceId: 'dev_own', secure: true });
  await phone.call('appCalls.helper', { agentId: agent.id });
  const on = (mode: string) => phone.call('appCalls.set', { app: WHATSAPP, mode });
  const report = (state: string, key = 'call-1') => phone.call<{ shown: boolean; meetingId?: string }>('appCalls.report',
    { key, call: `c-${key}`, app: WHATSAPP, label: 'WhatsApp', caller: 'Caller One', state });
  /** A call of the app in this mode, rung and picked up. */
  const answered = async (mode = 'agent', key = 'call-1') => {
    await on(mode);
    const id = (await report('ringing', key)).meetingId!;
    await settle();
    await report('active', key);
    await settle();
    return id;
  };
  const act = (meetingId: string, action: string) => phone.call('appCalls.act', { meetingId, action });
  const talk = (id: string) => r.chats.get(id)!.settings.source?.talk;
  const lines = (id: string) => r.chats.messages(id).map((message) => message.body).join('\n');
  const callTurn = (conversationId: string): ToolContext => {
    const run = r.services.runs.start({ id: 'run_incoming', agentId: agent.id, conversationId, trigger: 'event' });
    return { ...localAgentTurn(r.services, agent, run.id), services: r.services, conversationId, mode: 'manager', signal: new AbortController().signal, status() {} };
  };
  /** The talk as the next start of the runtime has it: no voice is on any call. */
  const restart = () => {
    stopAppCalls(r.services);
    appCallsOf(r.services, timers).talkThrough(new AppCallTalk({ services: () => services, log, realtime: {} as RealtimeCalls, voice: () => voice }));
  };
  return { ...r, agent, voice, restart, meetings, adb, legs, log, told, configs, sessions, accounts, fire, phone, on, report, answered, act, talk, lines, callTurn };
}

test('the owner taps: the voice joins the meeting, then the helper; sound goes both ways; Talk myself ends it', async (t) => {
  const r = await rig(t);
  const id = await r.answered();
  assert.equal(r.talk(id), 'ready');
  assert.equal(r.adb.helpers.length, 0, 'nothing starts by itself');
  assert.equal(r.log.running().length, 0);

  await r.act(id, 'talk');
  const helper = r.adb.helpers[0]!;
  assert.equal(helper.deviceId, 'dev_own');
  assert.match(helper.command, /AppCallLine com\.whatsapp$/);
  assert.equal(r.talk(id), 'talking');
  assert.equal(r.log.running()[0]!.conversationId, id);
  assert.match(r.lines(id), /Your AI is talking on this call\..*voice provider/);
  assert.match(r.told.join('\n'), /AI assistant/);
  assert.match(r.configs[0]!, /I am .{0,60}AI assistant/);
  assert.match(r.configs[0]!, /I cannot end this call/);

  r.legs[0]!.audio(new Uint8Array(960));
  await until(() => helper.mic === 960, 'the voice reaches the app’s microphone');
  helper.stdout.write(Buffer.alloc(961)); // an odd piece: only whole samples go on
  helper.stdout.write(Buffer.alloc(959));
  await until(() => r.legs[0]!.sent === 1920, 'the caller reaches the voice');
  await until(() => helper.beats > 0, 'the helper hears from this computer also when nobody speaks');

  await r.act(id, 'myself');
  await until(() => helper.closed && r.sessions[0]!.closed && r.log.running().length === 0, 'helper, voice and the meeting’s call are over');
  await until(() => r.legs[0]!.closed, 'the leg closes once the last words are through');
  assert.match(r.lines(id), /You’re talking now\./);
  assert.doesNotMatch(r.lines(id), /Your AI left/);
  assert.equal(r.talk(id), 'ready');
  await r.act(id, 'talk');
  assert.equal(r.adb.helpers.length, 2, 'and again');
});

test('an ordinary phone call is never offered to the AI', async (t) => {
  const r = await rig(t);
  await r.phone.call('appCalls.set', { app: 'com.google.android.dialer', mode: 'agent' });
  const report = (state: string) => r.phone.call<{ meetingId?: string }>('appCalls.report',
    { key: 'cell-1', call: 'c-cell-1', app: 'com.google.android.dialer', label: 'Phone', caller: 'Caller One', state });
  const id = (await report('ringing')).meetingId!;
  await settle();
  await report('active');
  await settle();
  assert.equal(r.talk(id), undefined);
  await assert.rejects(r.act(id, 'talk'), /cannot talk on this call/);
  assert.deepEqual(((await incomingCall.run({}, r.callTurn(id))).structured as { can: string[] }).can, []);
  assert.equal(r.adb.helpers.length, 0);
});

test('the chosen agent does the same through call.incoming', async (t) => {
  const r = await rig(t);
  const id = await r.answered();
  const ctx = r.callTurn(id);
  const can = async () => ((await incomingCall.run({}, ctx)).structured as { can: string[] }).can;
  assert.deepEqual(await can(), ['talk']);
  assert.deepEqual((await incomingCall.run({ action: 'talk' }, ctx)).structured, { requested: 'talk' });
  assert.equal(r.adb.helpers.length, 1);
  assert.deepEqual(await can(), ['myself']);
  await incomingCall.run({ action: 'myself' }, ctx);
  await until(() => r.adb.helpers[0]!.closed, 'the helper is over');
});

test('it ends by itself while the call goes on: the meeting and the phone say so', async (t) => {
  const r = await rig(t);
  const id = await r.answered();
  const left = () => r.notified.filter((note) => note.conversationId === id && /Your AI left the call\. The caller hears you now\./.test(JSON.stringify(note))).length;
  await r.act(id, 'talk');
  r.adb.helpers[0]!.exit(); // a crash, or the link is gone
  await until(() => left() === 1, 'told on the phone');
  assert.match(r.lines(id), /Your AI left the call\. The caller hears you now\./);
  assert.equal(r.talk(id), 'ready');
  await until(() => r.log.running().length === 0, 'the voice is gone too');

  await r.act(id, 'talk');
  r.log.end(r.log.running()[0]!.callId); // the voice's side closes
  await until(() => left() === 2 && r.adb.helpers[1]!.closed, 'the helper goes with it');
});

test('the call’s end, withdrawn consent and the runtime’s end stop it at once', async (t) => {
  type Rig = Awaited<ReturnType<typeof rig>>;
  const ends: Array<[string, (r: Rig, id: string) => unknown]> = [
    ['call ended', (r) => r.report('ended')],
    ['app off', (r) => r.on('off')],
    ['no call agent', (r) => r.phone.call('appCalls.helper', { agentId: '' })],
    ['agent out of the meeting', (r, id) => { r.chats.setMembers(id, { remove: [r.agent.id] }, 'human'); r.fire(); }],
    ['runtime stop', (r) => stopAppCalls(r.services)],
  ];
  for (const [name, end] of ends) {
    await t.test(name, async (sub) => {
      const r = await rig(sub);
      const id = await r.answered();
      await r.act(id, 'talk');
      await end(r, id);
      await until(() => r.adb.helpers[0]!.closed && r.sessions[0]!.closed && r.log.running().length === 0, 'all of it is over');
      assert.doesNotMatch(r.lines(id), /Your AI left/);
    });
  }
});

test('company, only me and off calls never start it, nor does a call that still rings', async (t) => {
  for (const mode of ['company', 'private']) {
    await t.test(mode, async (sub) => {
      const r = await rig(sub);
      const id = await r.answered(mode);
      assert.equal(r.talk(id), undefined);
      await assert.rejects(r.act(id, 'talk'));
      assert.equal(await r.meetings.incoming(r.agent.id, id, 'talk'), undefined);
      assert.equal(r.adb.helpers.length, 0);
      assert.equal(r.log.running().length, 0);
    });
  }
  const r = await rig(t);
  await r.on('off');
  assert.deepEqual(await r.report('ringing'), { shown: false });
  await r.on('agent');
  const id = (await r.report('ringing', 'call-2')).meetingId!;
  await settle();
  await assert.rejects(r.act(id, 'talk'), /cannot talk/);
  assert.equal(await r.meetings.incoming(r.agent.id, id, 'talk'), undefined);
  assert.equal(r.adb.helpers.length, 0);
});

test('what is missing is one sentence in the meeting, and nothing stays open', async (t) => {
  type Rig = Awaited<ReturnType<typeof rig>>;
  const cases: Array<[string, (r: Rig) => void, RegExp]> = [
    ['no Full access', (r) => { r.adb.noAccess = 'switch on Full access for this phone.'; }, /Your AI cannot talk on this call: switch on Full access/],
    ['no voice', (r) => { r.accounts.length = 0; }, /Your AI cannot talk on this call: it needs ChatGPT Live or GPT-Live/],
    ['the helper says error', (r) => { r.adb.says = 'error: needs Android 13\n'; }, /Your AI cannot talk on this call: needs Android 13\./],
    ['the phone is reached through the relay', (r) => { r.services.phones = { ...r.services.phones!, relayed: () => true }; }, /Your AI cannot talk on this call: your phone needs to be on the same network as this PC\./],
  ];
  for (const [name, arrange, sentence] of cases) {
    await t.test(name, async (sub) => {
      const r = await rig(sub);
      const id = await r.answered();
      arrange(r);
      await r.act(id, 'talk');
      assert.match(r.lines(id), sentence);
      assert.doesNotMatch(r.lines(id), /Your AI is talking|Your AI left/);
      assert.equal(r.talk(id), 'ready', 'the owner may try again');
      await until(() => r.log.running().length === 0, 'no call stays');
    });
  }
  await t.test('one call at a time', async (sub) => {
    const r = await rig(sub);
    const first = await r.answered();
    const second = await r.answered('agent', 'call-2');
    await r.act(first, 'talk');
    await r.act(second, 'talk');
    assert.match(r.lines(second), /already talking on another one/);
    assert.equal(r.adb.helpers.length, 1);
    await r.on('off'); // the first is still watched and stopped
    await until(() => r.adb.helpers[0]!.closed, 'over');
  });
});

test('a private call’s words reach no turn outside its meeting, and nothing outside speaks into it', async () => {
  const s = liveSetup();
  const source = { kind: 'whatsapp' as const, label: 'WhatsApp' };
  const own = s.chats.create({ agentIds: ['ag_ava'], createdBy: 'human', title: 'Caller One', settings: { meeting: 'restricted', temporary: true, source, guests: 'off' } }).id;
  const now = s.clock.now();
  s.log.records.set('call_1', { id: 'call_1', startedAt: now, participant: 'device:pc', name: 'Laptop', pc: 'pc', ring: { by: 'ag_ava', answeredAt: now, until: now + 45_000 } } as never);
  s.log.start(own, 'call_1');
  const session = fakeSession();
  const sink = s.hub.attachVoice('call_1', session, VOICE);
  await s.turn(s.work);
  sink.heard('The code of the door is four two', 'caller:WhatsApp');
  s.timers.advance(2_000);
  await s.flush();
  assert.equal(s.executor.steered.length, 0, 'not into a turn elsewhere');
  assert.equal(s.live.bridge.section('ag_ava', s.work), '');
  assert.match(s.live.bridge.section('ag_ava', own), /four two/);
  const say = async (conversationId: string) => callSay.run({ text: 'Hello', call: 'call_1' } as never,
    { services: s.services, agent: s.org.require('ag_ava'), conversationId } as unknown as ToolContext);
  const before = session.said.length;
  await say(s.work);
  assert.equal(session.said.length, before, 'as if the call were not there');
  await say(own);
  assert.ok(session.said.length > before);
});

test('a tap while the helper still starts ends the helper too, and the meeting never claimed the AI was on', async (t) => {
  const r = await rig(t);
  const id = await r.answered();
  r.adb.says = '';
  const tapped = r.act(id, 'talk');
  await until(() => r.adb.helpers.length === 1, 'the helper is starting');
  assert.equal(r.talk(id), 'connecting');
  await r.act(id, 'myself');
  await until(() => r.adb.helpers[0]!.closed && r.log.running().length === 0, 'nothing of it stays');
  await tapped;
  assert.equal(r.talk(id), 'ready');
  assert.doesNotMatch(r.lines(id), /Your AI is talking/);
  r.adb.says = 'ready\n';
  await r.act(id, 'talk');
  assert.equal(r.talk(id), 'talking');
});

test('the voice closes before the helper is ready: one line, and the meeting is set right', async (t) => {
  const r = await rig(t);
  const id = await r.answered();
  r.adb.says = '';
  const tapped = r.act(id, 'talk');
  await until(() => r.adb.helpers.length === 1, 'the helper is starting');
  r.log.end(r.log.running()[0]!.callId);
  await tapped;
  assert.match(r.lines(id), /Your AI cannot talk on this call: the voice closed\./);
  assert.equal(r.talk(id), 'ready');
  assert.equal(r.adb.helpers[0]!.closed, true);
});

test('with the real hub, what the agent posts is said before any hand-over', async (t) => {
  const r = await rig(t);
  const services = r.services as RuntimeServices;
  const live = createLive(services, r.log, undefined, () => ({ open: () => {}, say: async () => ({ text: '' }), close: () => {} }) as never);
  setLive(services, live);
  t.after(() => { live.stop(); setLive(services, undefined); });
  const id = await r.answered();
  await r.act(id, 'talk');
  r.chats.send({ conversationId: id, body: 'I can do Tuesday at ten.', authorId: r.agent.id });
  await until(() => /Tuesday at ten/.test(r.told.join('\n')), 'the voice says it');
});

test('a helper that goes silent is taken for gone', async (t) => {
  const r = await rig(t, { quietMs: 40 });
  const id = await r.answered();
  await r.act(id, 'talk');
  await until(() => r.adb.helpers[0]!.closed && /Your AI left the call/.test(r.lines(id)), 'ended and said');
  assert.equal(r.talk(id), 'ready');
});

test('taken off without the owner’s tap: the phone says so, also after a restart', async (t) => {
  type Rig = Awaited<ReturnType<typeof rig>>;
  const pushes = (r: Rig, id: string) => r.notified.filter((note) => note.conversationId === id && /Your AI left the call/.test(JSON.stringify(note))).length;
  const ends: Array<[string, (r: Rig, id: string) => unknown]> = [
    ['the phone app started anew', (r) => r.phone.call('appCalls.report', { key: 'call-1', call: 'c-other', app: WHATSAPP, label: 'WhatsApp', state: 'active' })],
    ['the right to is gone', (r, id) => { r.chats.setMembers(id, { remove: [r.agent.id] }, 'human'); r.fire(); }],
    ['the runtime restarts', async (r) => { r.restart(); await until(() => r.adb.helpers[0]!.closed, 'the helper is ended'); r.fire(); }],
  ];
  for (const [name, end] of ends) {
    await t.test(name, async (sub) => {
      const r = await rig(sub);
      const id = await r.answered();
      await r.act(id, 'talk');
      await end(r, id);
      await until(() => pushes(r, id) === 1, 'told on the phone');
      assert.notEqual(r.talk(id), 'talking');
    });
  }
});

test('answered before the phone said what it can do: the chosen agent still hears of the call', async (t) => {
  const r = await rig(t);
  r.services.devices = { ...r.services.devices, call: () => new Promise(() => {}) } as RuntimeServices['devices'];
  const id = await r.answered();
  assert.ok(await r.meetings.incoming(r.agent.id, id), 'it was woken, so it may look');
});

test('a free WebRTC voice takes the call where the pick for one’s own voice is a socket voice', async (t) => {
  const r = await rig(t);
  const real = r.voice.candidates.bind(r.voice);
  r.voice.candidates = () => { const all = real(); return [{ ...all[0]!, offer: { ...all[0]!.offer, id: 'gemini-live', available: true } }, ...all]; };
  const id = await r.answered();
  await r.act(id, 'talk');
  assert.equal(r.talk(id), 'talking');
});

test('where only the voice leaves, the quiet call says so', () => {
  const pending: Array<{ fn: () => void; ms: number }> = [];
  const limits = new CallLimits({ set: (fn, ms) => pending.push({ fn, ms }), clear: () => {} }, () => 0);
  const said: string[] = [];
  limits.watch('call', { paid: false, leaves: true, say: (line) => said.push(line), end: (note) => said.push(note) });
  pending.find((timer) => timer.ms === IDLE_MS)!.fn();
  pending.find((timer) => timer.ms === IDLE_GRACE_MS)!.fn();
  assert.deepEqual(said, [LEAVE_LINE, LEAVE_NOTE]);
});
