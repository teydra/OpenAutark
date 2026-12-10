// Calls rebuilt (DESIGN 07.12.2026 §5): every voice a call can run on – a WebRTC live voice, a socket realtime model, the free
// talker voice – is the hub's one session (runtime/calls/voice/voice-calls.ts). For each, on the real hub and dispatcher: a
// spoken stop ends the agent's running turn and cuts the voice, an injected line reaches the voice, and the voice is told of
// the agent's tool call. A live voice that fails gives the same call to the talker; a leg's audio source stays what it is.
// Owns: these assertions only. Never: a provider, a socket or a model.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AudioSource, LiveVoiceConfig, LiveVoiceEvents } from '../../../src/shared/model/call-live.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import type { RunItem } from '../../../src/shared/model/runs.ts';
import { DIGEST_EVERY_MS } from '../../../src/runtime/calls/live/digest.ts';
import { STOP_PAUSE_MS } from '../../../src/runtime/calls/live/stop-detector.ts';
import type { VoiceEngine, VoiceEngineEvents } from '../../../src/runtime/calls/realtime/engine.ts';
import type { CallTalker } from '../../../src/runtime/calls/talker.ts';
import { engineCandidates, socketCandidate, type EngineCandidate } from '../../../src/runtime/calls/voice/engine-choice.ts';
import { createSocketVoice } from '../../../src/runtime/calls/voice/socket-voice.ts';
import { VoiceCalls, type VoiceCallsDeps } from '../../../src/runtime/calls/voice/voice-calls.ts';
import { renderEndBlock } from '../../../src/runtime/calls/live/delta-render.ts';
import { fakeSession, liveSetup } from './live-fixture.ts';

const CALL = 'call_1';
const ACCOUNT = { id: 'acc_oai', provider: 'openai', label: 'OpenAI', auth: 'api_key', state: 'ok', priority: 1, enabled: true, detected: false, createdAt: 0 } as unknown as Account;
const CONFIG: LiveVoiceConfig = { engine: 'gpt-realtime', model: 'gpt-realtime-mini', instructions: 'I am Ava.', context: '', history: [], tools: false };
const talkerCandidate = (): EngineCandidate => engineCandidates({ accounts: [], realtime: 'off', socket: undefined, socketLocked: false, mayBill: () => false, liveOn: () => 0 }).find((one) => one.offer.id === 'talker')!;
const settled = async () => { for (let round = 0; round < 5; round++) await new Promise<void>((resolve) => setImmediate(resolve)); };

/** A talker that records what its voice seam asked of it. */
function fakeTalker() {
  const notes: string[] = [];
  const cuts: string[] = [];
  const talker = { note: (_conversationId: string, _callId: string, text: string) => { notes.push(text); return true; }, cut: (_conversationId: string, callId: string) => { cuts.push(callId); } } as unknown as CallTalker;
  return { talker, notes, cuts };
}

/** The live parts with a running call and a VoiceCalls on its hub. */
function setup(deps: Partial<VoiceCallsDeps> = {}, candidates: () => EngineCandidate[] = () => [talkerCandidate()]) {
  const s = liveSetup();
  Object.assign(s.services, {
    accounts: { ...s.services.accounts, list: () => [], get: () => ACCOUNT, apiKey: async () => 'sk-test' },
    settings: { ...s.services.settings, get: () => ({ profile: { name: 'Gerd', language: 'de' }, voice: {},routing: { allowPaidFallback: true } }) },
  });
  Object.assign(s.log, { running: () => [{ callId: CALL, conversationId: s.call }], holder: () => 'device:pc', who: () => 'device:pc' });
  const fake = fakeTalker();
  const voices: VoiceCalls = new VoiceCalls({
    services: () => s.services, log: s.log as unknown as VoiceCallsDeps['log'], fetch: async () => { throw new Error('no network'); },
    connect: (() => { throw new Error('no socket'); }) as never, hub: () => s.hub, callTalker: fake.talker,
    ...deps,
  });
  voices.candidates = candidates;
  const entry = s.startCall(CALL);
  return { ...s, voices, entry, fake };
}

/** Ava works on a task of her own; then one shell command of that turn. Returns the running turn and how to run the command. */
async function avaWorks(s: ReturnType<typeof setup>) {
  s.tasks.create({ conversationId: s.work, title: 'Build the release', assigneeId: 'ag_ava', createdBy: 'human' });
  await s.flush();
  const run = s.executor.last();
  assert.equal(run.done, false);
  const tool = () => {
    const runId = s.dispatcher.activity()[0]!.runId;
    const item: RunItem = { id: 'ri_1', runId, seq: 1, kind: 'tool_call', name: 'shell.exec', data: { callId: 'c1', args: JSON.stringify({ command: 'npm test' }) }, createdAt: s.clock.now() };
    s.services.runs = { ...s.services.runs, items: () => [item] } as typeof s.services.runs;
    s.bus.emit('run.item', item);
    s.timers.advance(DIGEST_EVERY_MS);
  };
  return { run, tool };
}

const stopped = async (s: ReturnType<typeof setup>, run: { done: boolean }) => {
  s.timers.advance(STOP_PAUSE_MS);
  await s.flush();
  assert.ok(s.entry.state.stop, 'the stop is in the call\'s state');
  assert.equal(run.done, true, 'the agent\'s turn ended');
};

test('a WebRTC live voice: told of the tool call, takes an injected line, a spoken stop ends the turn and cuts it', async () => {
  const session = fakeSession();
  let events: LiveVoiceEvents | undefined;
  const live: EngineCandidate = { offer: { id: 'codex-live', label: 'ChatGPT Live', paid: 'plan', available: true }, model: 'live' } as EngineCandidate;
  const s = setup({ engine: () => ({ id: 'codex-live', open: async (_config, sink) => { events = sink; return { session, answer: 'v=0' }; } }) }, () => [live]);
  await s.voices.connect(CALL, 'pc', 'v=0');
  assert.equal(s.entry.state.voice?.engine, 'codex-live');
  const { run, tool } = await avaWorks(s);
  tool();
  assert.ok(session.said.some((line) => line.startsWith('inform[status:ag_ava]') && line.includes('npm test')), 'told of the tool call');
  s.chats.send({ conversationId: s.call, authorId: 'ag_ava', authorKind: 'agent', body: 'Urgent: the disk is full.' });
  assert.ok(session.said.some((line) => line.startsWith('tell: ') && line.includes('Urgent: the disk is full.')), 'the agent\'s line reaches the voice');
  const before = session.said.length;
  events!.heardPartial('Stop', 'person-mic');
  await stopped(s, run);
  assert.ok(session.said.slice(before).includes('interrupt'), 'the voice is cut');
  s.voices.stop();
});

test('a WebRTC shared voice in a call Ben rang (chat lead Ava) opens as Ben, the agent the hub gets for the session', async () => {
  let opened = '';
  const live: EngineCandidate = { offer: { id: 'codex-live', label: 'ChatGPT Live', paid: 'plan', available: true }, model: 'live' } as EngineCandidate;
  const s = setup({ engine: () => ({ id: 'codex-live', open: async (config, _sink) => { opened = config.instructions; return { session: fakeSession(), answer: 'v=0' }; } }) }, () => [live]);
  s.hub.configure(CALL, { scope: 'chat', lead: 'ag_ben' });
  await s.voices.connect(CALL, 'pc', 'v=0');
  assert.match(opened, /speak as Ben/, 'the voice opens as Ben');
  assert.doesNotMatch(opened, /speak as Ava/, 'not as the chat\'s lead');
  s.voices.stop();
});

test('a socket realtime voice: told of the tool call, takes an injected line, a spoken stop ends the turn and cuts provider and device', async () => {
  const did: string[] = [];
  let provider: VoiceEngineEvents | undefined;
  const engine: VoiceEngine = {
    id: 'fake',
    open: async (_config, sink) => {
      provider = sink;
      return {
        sendAudio: () => undefined, interrupt: () => { did.push('interrupt'); }, inform: (text) => { did.push(`inform: ${text}`); },
        addText: (role, text) => { did.push(`${role}: ${text}`); }, redirect: (text) => { did.push(`redirect: ${text}`); }, close: () => { did.push('close'); },
      };
    },
  };
  const s = setup({ socketEngine: () => engine });
  let cut = 0;
  const handle = await s.voices.openSocket({
    callId: CALL, conversationId: s.call, leg: 'pc', agentId: 'ag_ava', candidate: socketCandidate(ACCOUNT, CONFIG.model), config: CONFIG,
    onAudio: () => undefined, onInterrupt: () => { cut += 1; },
  }, {});
  assert.equal(handle.hub, true, 'the session is the hub\'s');
  assert.equal(s.entry.state.voice?.transport, 'socket');
  const { run, tool } = await avaWorks(s);
  tool();
  assert.ok(did.some((line) => line.startsWith('inform: Status of Ava') && line.includes('npm test')), 'told of the tool call');
  s.chats.send({ conversationId: s.call, authorId: 'ag_ava', authorKind: 'agent', body: 'Urgent: the disk is full.' });
  assert.ok(did.some((line) => line.startsWith('user: ') && line.includes('"Urgent: the disk is full."')), 'the agent\'s line reaches the voice, as quoted data');
  const cutBefore = cut;
  provider!.heardPartial?.('Stop');
  await stopped(s, run);
  assert.ok(did.includes('interrupt'), 'the provider\'s answer is cut');
  assert.ok(cut > cutBefore, 'and what the device has not played');
  handle.close();
  assert.ok(did.includes('close'));
  s.voices.stop();
});

test('the free talker voice: told of the tool call, takes an injected line, a spoken stop ends the turn and cuts its answer', async () => {
  const s = setup();
  s.voices.holdTalker(s.call, CALL);
  await settled();
  assert.equal(s.entry.state.voice?.engine, 'talker');
  const { run, tool } = await avaWorks(s);
  tool();
  assert.ok(s.fake.notes.some((note) => note.includes('Status of Ava') && note.includes('npm test')), 'told of the tool call');
  s.entry.session!.tell('Urgent: the disk is full.');
  assert.ok(s.fake.notes.some((note) => note.includes('"Urgent: the disk is full."')), 'the injected line reaches the voice');
  // the person's spoken line is a quiet row of the call, as the device writes it
  s.chats.send({ conversationId: s.call, body: 'Stopp. Nein, hör auf', authorId: 'human', authorKind: 'human', silent: true, mentions: [], speech: { source: 'endpoint', live: true }, meta: { call: { id: CALL, participant: 'device:pc', name: 'Laptop' } } });
  await stopped(s, run);
  assert.ok(s.fake.cuts.includes(CALL), 'the talker\'s answer is cut');
  s.voices.stop();
});

test('a live voice that cannot connect: the same call goes to the talker, and its voice is the hub\'s', async () => {
  const live: EngineCandidate = { offer: { id: 'codex-live', label: 'ChatGPT Live', paid: 'plan', available: true }, model: 'live' } as EngineCandidate;
  const started: string[] = [];
  const s: ReturnType<typeof setup> = setup({
    engine: (candidate) => (candidate.offer.id === 'codex-live' ? { id: 'codex-live', open: async () => { throw new Error('no voice time'); } } : undefined) as never,
    talker: (conversationId, callId) => { started.push(callId); s.voices.holdTalker(conversationId, callId); },
  }, () => [live, talkerCandidate()]);
  await assert.rejects(s.voices.connect(CALL, 'pc', 'v=0'), /No live voice engine/);
  await settled();
  assert.deepEqual(started, [CALL]);
  assert.equal(s.entry.state.voice?.engine, 'talker');
  s.entry.session!.inform('Status of Ben: idle', 'status:ag_ben');
  assert.ok(s.fake.notes.some((note) => note.includes('Status of Ben: idle')));
  s.voices.stop();
});

test('a socket voice that drops mid-call: the device hears the plain line and the talker takes the same call', async () => {
  let provider: VoiceEngineEvents | undefined;
  const engine: VoiceEngine = { id: 'fake', open: async (_config, sink) => { provider = sink; return { sendAudio: () => undefined, interrupt: () => undefined, addText: () => undefined, close: () => undefined }; } };
  const s: ReturnType<typeof setup> = setup({ socketEngine: () => engine, talker: (conversationId, callId) => s.voices.holdTalker(conversationId, callId) });
  const heard: Array<string | undefined> = [];
  await s.voices.openSocket({ callId: CALL, conversationId: s.call, leg: 'pc', agentId: 'ag_ava', candidate: socketCandidate(ACCOUNT, CONFIG.model), config: CONFIG, onAudio: () => undefined, onInterrupt: () => undefined }, { closed: (reason) => { heard.push(reason); } });
  provider!.closed?.('The connection was lost.');
  await settled();
  assert.deepEqual(heard, ['The live voice ended – using the free voice.']);
  assert.equal(s.entry.state.voice?.engine, 'talker');
  s.voices.stop();
});

test('a socket voice stamps what it hears with its leg\'s source: a caller is never the person', async () => {
  let provider: VoiceEngineEvents | undefined;
  const engine: VoiceEngine = { id: 'fake', open: async (_config, sink) => { provider = sink; return { sendAudio: () => undefined, interrupt: () => undefined, addText: () => undefined, close: () => undefined }; } };
  const sources: AudioSource[] = [];
  const events = { heard: (_text: string, source: AudioSource) => sources.push(source), heardPartial: (_text: string, source: AudioSource) => sources.push(source) } as unknown as LiveVoiceEvents;
  const voice = createSocketVoice({ engine: 'gpt-realtime', account: ACCOUNT, key: 'sk-test', connect: (() => { throw new Error('no socket'); }) as never, provider: () => engine });
  await voice.open(CONFIG, events, { source: 'caller:front desk' });
  provider!.heardPartial?.('Stop');
  provider!.heard?.('Stop everything.');
  assert.deepEqual(sources, ['caller:front desk', 'caller:front desk']);
});

test('the app\'s language does not limit the stop words: German in an English app, English in a German one', async () => {
  for (const [language, said] of [['en', 'Stopp. Nein, hör auf'], ['de', 'stop it']]) {
    let events: LiveVoiceEvents | undefined;
    const live: EngineCandidate = { offer: { id: 'codex-live', label: 'ChatGPT Live', paid: 'plan', available: true }, model: 'live' } as EngineCandidate;
    const s = setup({ engine: () => ({ id: 'codex-live', open: async (_config, sink) => { events = sink; return { session: fakeSession(), answer: 'v=0' }; } }) }, () => [live]);
    Object.assign(s.services, { settings: { ...s.services.settings, get: () => ({ profile: { name: 'Ben', language }, voice: {}, routing: { allowPaidFallback: true } }) } });
    await s.voices.connect(CALL, 'pc', 'v=0');
    const { run } = await avaWorks(s);
    events!.heard(said, 'person-mic');
    await stopped(s, run);
    s.voices.stop();
  }
});

test('a long post reaches each voice capped inside exactly one wrapper: "… more in the chat" stands within it', async () => {
  const post = 'The build log says "ok". '.repeat(80); // 2,000 characters
  const count = (text: string) => text.split('[Chat note').length - 1;

  const did: string[] = [];
  const engine: VoiceEngine = { id: 'fake', open: async () => ({ sendAudio: () => undefined, interrupt: () => undefined, addText: (_role, text) => { did.push(text); }, close: () => undefined }) };
  const socket = setup({ socketEngine: () => engine });
  await socket.voices.openSocket({ callId: CALL, conversationId: socket.call, leg: 'pc', agentId: 'ag_ava', candidate: socketCandidate(ACCOUNT, CONFIG.model), config: CONFIG, onAudio: () => undefined, onInterrupt: () => undefined }, {});
  socket.chats.send({ conversationId: socket.call, authorId: 'ag_ava', authorKind: 'agent', body: post });
  const note = did.find((text) => text.includes('The build log'))!;
  assert.equal(count(note), 1);
  assert.ok(note.endsWith('… more in the chat"'), 'the closing quote is whole');
  assert.ok(note.length < 1_000);
  socket.voices.stop();

  const session = fakeSession();
  const live: EngineCandidate = { offer: { id: 'codex-live', label: 'ChatGPT Live', paid: 'plan', available: true }, model: 'live' } as EngineCandidate;
  const rtc = setup({ engine: () => ({ id: 'codex-live', open: async () => ({ session, answer: 'v=0' }) }) }, () => [live]);
  await rtc.voices.connect(CALL, 'pc', 'v=0');
  rtc.chats.send({ conversationId: rtc.call, authorId: 'ag_ava', authorKind: 'agent', body: post });
  const told = session.said.find((line) => line.includes('The build log'))!;
  assert.equal(count(told), 1);
  assert.ok(told.endsWith('… more in the chat\n"""'), 'the wrapper is whole');
  assert.ok(told.length < 1_000);
  rtc.voices.stop();
});

test('a group call\'s socket voice: the speaking mark and the agents\' lines name the author of its chat rows, not the speaker the hub would guess', async () => {
  let provider: VoiceEngineEvents | undefined;
  let opened = '';
  const engine: VoiceEngine = { id: 'fake', open: async (config, sink) => { provider = sink; opened = config.instructions; return { sendAudio: () => undefined, interrupt: () => undefined, addText: () => undefined, close: () => undefined }; } };
  const s = setup({ socketEngine: () => engine });
  // Ava rang (the hub's lead and its first speaker); the device's realtime session speaks as Ben and writes its rows itself,
  // under Ben (realtime/session.ts) – the chat shows Ben, so the call's lines for the agents must too
  const rows: Array<{ authorId: string; body: string }> = [];
  const said = (text: string) => { rows.push(s.chats.send({ conversationId: s.call, authorId: 'ag_ben', authorKind: 'agent', silent: true, body: text, meta: { via: 'voice', call: { id: CALL, participant: 'agent:ag_ben', name: 'Ben', spoken: true, voice: 'realtime' } } })); };
  await s.voices.openSocket({ callId: CALL, conversationId: s.call, leg: 'pc', agentId: 'ag_ben', candidate: socketCandidate(ACCOUNT, CONFIG.model), config: CONFIG, onAudio: () => undefined, onInterrupt: () => undefined }, { said });
  assert.match(opened, /Ben/, 'the voice opens as Ben');
  assert.doesNotMatch(opened, /voice of Ava|speak as Ava/, 'not told it is the lead');
  for (const text of ['Ben here: the release notes are done.', 'Ben again: the build is green.']) { // one voice, two answers
    provider!.answerStarted();
    assert.deepEqual(s.entry.state.agents.filter((agent) => agent.speaking).map((agent) => agent.agentId), ['ag_ben'], 'the live mark');
    assert.equal(s.hub.speaker(s.entry), 'ag_ben', 'what a hand-over of this answer goes to');
    provider!.said(text);
    provider!.answerDone();
  }
  s.chats.send({ conversationId: s.call, authorId: 'ag_ava', authorKind: 'agent', body: 'I checked the store listing.' });
  await settled();
  const lines = s.entry.lines.filter((line) => line.who === 'voice' || line.who === 'agent');
  assert.deepEqual(lines.map((line) => [line.who, line.agentId, line.name]), [['voice', 'ag_ben', 'Ben'], ['voice', 'ag_ben', 'Ben'], ['agent', 'ag_ava', 'Ava']]);
  assert.deepEqual(rows.map((row) => row.authorId), ['ag_ben', 'ag_ben'], 'the same id the chat rows carry');
  const block = renderEndBlock(s.entry.lines, { selfName: 'Ava', role: 'in', person: 'Gerd', time: () => '', nameOf: (id) => s.hub.nameOf(s.entry, id) })!;
  assert.match(block, /Ben's voice \(\d+ words[^)]*\): "Ben here: the release notes are done\."/);
  assert.match(block, /Ben's voice \(\d+ words[^)]*\): "Ben again: the build is green\."/);
  assert.doesNotMatch(block, /My voice/, 'Ava never reads Ben\'s words as her own');
  s.voices.stop();
});
