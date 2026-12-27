// Calls rebuilt (DESIGN 07.12.2026 §5): every voice a call can run on – a WebRTC live voice, a socket realtime model, the hub's one session (runtime/calls/voice/voice-calls.ts). For each, on the real hub and dispatcher:
// "stop" and a voice that answers "Stopped." leave the agent's running turn alone, an injected line reaches the voice, and
// the voice is told of the agent's tool call. A leg's audio source stays what it is.
// Owns: these assertions only. Never: a provider, a socket or a model.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AudioSource, LiveVoiceConfig, LiveVoiceEvents } from '../../../src/shared/model/call-live.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import type { RunItem } from '../../../src/shared/model/runs.ts';
import { DIGEST_EVERY_MS } from '../../../src/runtime/calls/live/digest.ts';
import type { VoiceEngine, VoiceEngineEvents, VoiceEngineSession } from '../../../src/runtime/calls/realtime/engine.ts';
import { engineCandidates, socketCandidate, type EngineCandidate } from '../../../src/runtime/calls/voice/engine-choice.ts';
import { createSocketVoice } from '../../../src/runtime/calls/voice/socket-voice.ts';
import { LATE_MS, MUTE_MS, RENEW_MS, VoiceCalls, type VoiceCallsDeps } from '../../../src/runtime/calls/voice/voice-calls.ts';
import { renderEndBlock } from '../../../src/runtime/calls/live/delta-render.ts';
import { fakeSession, liveSetup } from './live-fixture.ts';

const CALL = 'call_1';
const ACCOUNT = { id: 'acc_oai', provider: 'openai', label: 'OpenAI', auth: 'api_key', state: 'ok', priority: 1, enabled: true, detected: false, createdAt: 0 } as unknown as Account;
const CONFIG: LiveVoiceConfig = { engine: 'gpt-realtime', model: 'gpt-realtime-mini', instructions: 'I am Ava.', context: '', history: [], tools: false };
const settled = async () => { for (let round = 0; round < 5; round++) await new Promise<void>((resolve) => setImmediate(resolve)); };

/** The live parts with a running call and a VoiceCalls on its hub. */
function setup(deps: Partial<VoiceCallsDeps> = {}, candidates: () => EngineCandidate[] = () => []) {
  const s = liveSetup();
  Object.assign(s.services, {
    accounts: { ...s.services.accounts, list: () => [], get: () => ACCOUNT, apiKey: async () => 'sk-test' },
    settings: { ...s.services.settings, get: () => ({ profile: { name: 'Gerd' }, voice: {},routing: { allowPaidFallback: true } }) },
  });
  Object.assign(s.log, { running: () => [{ callId: CALL, conversationId: s.call }], holder: () => 'device:pc', who: () => 'device:pc' });
  const voices: VoiceCalls = new VoiceCalls({
    services: () => s.services, log: s.log as unknown as VoiceCallsDeps['log'], fetch: async () => { throw new Error('no network'); },
    connect: (() => { throw new Error('no socket'); }) as never, hub: () => s.hub, timers: s.timers,
    ...deps,
  });
  voices.candidates = candidates;
  const entry = s.startCall(CALL);
  return { ...s, voices, entry };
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

test('a WebRTC live voice: told of the tool call, takes an injected line, and "stop" is a line like any other', async () => {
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
  events!.heard('Stop, not like that', 'person-mic');
  events!.answerStarted();
  events!.answerDelta?.();
  events!.said('Stopped.', { words: 1 });
  events!.answerDone();
  await s.flush();
  assert.equal(run.done, false, 'neither the word nor the voice\'s answer stops the turn');
  assert.ok(s.entry.lines.some((line) => line.who === 'person' && line.text === 'Stop, not like that'), 'it is a line of the call');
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

/** A provider session that does nothing. */
const SILENT: VoiceEngineSession = { sendAudio: () => undefined, interrupt: () => undefined, addText: () => undefined, inform: () => undefined, redirect: () => undefined, setQuiet: () => undefined, close: () => undefined };

test('a socket realtime voice: told of the tool call, takes an injected line, and "stop" ends no turn', async () => {
  const did: string[] = [];
  let provider: VoiceEngineEvents | undefined;
  const engine: VoiceEngine = {
    id: 'fake',
    open: async (_config, sink) => {
      provider = sink;
      return {
        sendAudio: () => undefined, interrupt: () => { did.push('interrupt'); }, inform: (text) => { did.push(`inform: ${text}`); },
        addText: (role, text) => { did.push(`${role}: ${text}`); }, redirect: (text) => { did.push(`redirect: ${text}`); }, setQuiet: () => undefined, close: () => { did.push('close'); },
      };
    },
  };
  const s = setup({ socketEngine: () => engine });
  let cut = 0;
  const handle = await s.voices.openSocket({
    callId: CALL, conversationId: s.call, leg: 'pc', agentId: 'ag_ava', candidate: socketCandidate({ account: ACCOUNT, model: CONFIG.model }), config: CONFIG,
    onAudio: () => undefined, onInterrupt: () => { cut += 1; },
  }, {});
  assert.equal(handle.hub, true, 'the session is the hub\'s');
  assert.equal(s.entry.state.voice?.transport, 'socket');
  const { run, tool } = await avaWorks(s);
  tool();
  assert.ok(did.some((line) => line.startsWith('inform: Status of Ava') && line.includes('npm test')), 'told of the tool call');
  s.chats.send({ conversationId: s.call, authorId: 'ag_ava', authorKind: 'agent', body: 'Urgent: the disk is full.' });
  assert.ok(did.some((line) => line.startsWith('user: ') && line.includes('"Urgent: the disk is full."')), 'the agent\'s line reaches the voice, as quoted data');
  provider!.heard('Stop, not like that');
  provider!.answerStarted();
  provider!.said('Stopped.');
  await s.flush();
  assert.equal(run.done, false, 'neither the word nor the voice\'s answer stops the turn');
  assert.ok(!did.includes('interrupt') && cut === 0, 'and the voice is heard to the end');
  handle.close();
  assert.ok(did.includes('close'));
  s.voices.stop();
});

test('a socket voice stamps what it hears with its leg\'s source: a caller is never the person', async () => {
  let provider: VoiceEngineEvents | undefined;
  const engine: VoiceEngine = { id: 'fake', open: async (_config, sink) => { provider = sink; return { ...SILENT }; } };
  const sources: AudioSource[] = [];
  const events = { heard: (_text: string, source: AudioSource) => sources.push(source), heardPartial: (_text: string, source: AudioSource) => sources.push(source) } as unknown as LiveVoiceEvents;
  const voice = createSocketVoice({ engine: 'gpt-realtime', account: ACCOUNT, key: 'sk-test', connect: (() => { throw new Error('no socket'); }) as never, provider: () => engine });
  await voice.open(CONFIG, events, { source: 'caller:front desk' });
  provider!.heardPartial?.('Stop');
  provider!.heard?.('Stop everything.');
  assert.deepEqual(sources, ['caller:front desk', 'caller:front desk']);
});

test('a long post reaches each voice capped inside exactly one wrapper: "… more in the chat" stands within it', async () => {
  const post = 'The build log says "ok". '.repeat(80); // 2,000 characters
  const count = (text: string) => text.split('[Chat note').length - 1;

  const did: string[] = [];
  const engine: VoiceEngine = { id: 'fake', open: async () => ({ ...SILENT, addText: (_role, text) => { did.push(text); } }) };
  const socket = setup({ socketEngine: () => engine });
  await socket.voices.openSocket({ callId: CALL, conversationId: socket.call, leg: 'pc', agentId: 'ag_ava', candidate: socketCandidate({ account: ACCOUNT, model: CONFIG.model }), config: CONFIG, onAudio: () => undefined, onInterrupt: () => undefined }, {});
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
  const engine: VoiceEngine = { id: 'fake', open: async (config, sink) => { provider = sink; opened = config.instructions; return { ...SILENT }; } };
  const s = setup({ socketEngine: () => engine });
  // Ava rang (the hub's lead and its first speaker); the device's realtime session speaks as Ben and writes its rows itself,
  // under Ben (realtime/session.ts) – the chat shows Ben, so the call's lines for the agents must too
  const rows: Array<{ authorId: string; body: string }> = [];
  const said = (text: string) => { rows.push(s.chats.send({ conversationId: s.call, authorId: 'ag_ben', authorKind: 'agent', silent: true, body: text, meta: { via: 'voice', call: { id: CALL, participant: 'agent:ag_ben', name: 'Ben', spoken: true, voice: 'realtime' } } })); };
  await s.voices.openSocket({ callId: CALL, conversationId: s.call, leg: 'pc', agentId: 'ag_ben', candidate: socketCandidate({ account: ACCOUNT, model: CONFIG.model }), config: CONFIG, onAudio: () => undefined, onInterrupt: () => undefined }, { said });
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
  const block = renderEndBlock(s.entry.lines, { selfName: 'Ava', role: 'in', person: 'Gerd', time: () => '' })!;
  assert.match(block, /Ben's voice \(\d+ words[^)]*\): "Ben here: the release notes are done\."/);
  assert.match(block, /Ben's voice \(\d+ words[^)]*\): "Ben again: the build is green\."/);
  assert.doesNotMatch(block, /My voice/, 'Ava never reads Ben\'s words as her own');
  s.voices.stop();
});

// ------------------------------------------------------------------ a newer model on a socket that never answers (7.1.39)

const NEWER = 'gpt-realtime-9';

/** A device's socket voice on a newer model with the tested one behind it; `opened` in order, `second` runs before the second one stands. */
async function newerSocket(second: () => Promise<void> = async () => undefined, models = [NEWER, CONFIG.model]) {
  const opened: Array<{ model: string; sink: VoiceEngineEvents; did: string[] }> = [];
  const engine: VoiceEngine = {
    id: 'fake',
    open: async (config, sink) => {
      const one = { model: config.model, sink, did: [] as string[] };
      opened.push(one);
      if (opened.length > 1) await second();
      return { ...SILENT, sendAudio: () => { one.did.push('audio'); }, addText: (role, words) => { one.did.push(`${role}: ${words}`); }, close: () => { one.did.push('close'); } };
    },
  };
  const s = setup({ socketEngine: () => engine });
  const ended: Array<string | undefined> = [];
  const handle = await s.voices.openSocket({
    callId: CALL, conversationId: s.call, leg: 'pc', agentId: 'ag_ava', candidate: socketCandidate({ account: ACCOUNT, model: models[0], models }), config: { ...CONFIG, model: models[0] },
    onAudio: () => undefined, onInterrupt: () => undefined,
  }, { closed: (reason) => { ended.push(reason); } });
  const wait = async (ms: number) => { s.timers.advance(ms); await settled(); };
  return { s, opened, handle, ended, wait };
}

test('a socket\'s newer model that never answers a person: the runtime opens the tested one itself, and it gets the words as theirs', async () => {
  const { s, opened, handle, ended, wait } = await newerSocket();
  assert.equal(handle.model, NEWER);
  opened[0].sink.heardPartial?.('What is');
  opened[0].sink.heard('What is new?');
  await wait(LATE_MS - 1);
  assert.equal(opened.length, 1);
  await wait(1);
  assert.deepEqual(opened.map((one) => one.model), [NEWER, CONFIG.model]);
  assert.deepEqual(opened[0].did, ['close']);
  assert.deepEqual(opened[1].did, ['user: What is new?'], 'the person\'s own words, no note about them');
  assert.deepEqual([handle.model, s.entry.state.voice?.model], [CONFIG.model, CONFIG.model], 'the device and the call name the one that speaks');
  assert.ok(s.voices.refused.has(ACCOUNT.id, NEWER), 'the next call does not begin with it');

  handle.session.sendAudio?.(new Uint8Array(2));
  assert.equal(opened[1].did.at(-1), 'audio', 'the device\'s sound goes to the new one');
  opened[0].sink.said('Too late.'); // the old one goes nowhere now
  opened[1].sink.answerStarted();
  opened[1].sink.said('All green.');
  await wait(RENEW_MS);
  assert.deepEqual(s.entry.lines.filter((line) => line.who !== 'system').map((line) => line.text), ['What is new?', 'All green.']);
  assert.deepEqual(ended, []);
  assert.equal(opened.length, 2);
  s.voices.stop();
});

test('a socket\'s newer model that takes a tell and stays silent: the tested one says it, once; a tested one alone is not watched', async () => {
  const { s, opened, handle, wait } = await newerSocket();
  handle.session.tell('The build is done.');
  await wait(MUTE_MS);
  assert.equal(opened.length, 1, 'a socket has longer than a WebRTC voice');
  await wait(LATE_MS - MUTE_MS);
  assert.deepEqual(opened.map((one) => one.did.filter((line) => line.includes('The build is done.')).length), [1, 1]);
  s.voices.stop();

  const tested = await newerSocket(undefined, [CONFIG.model]);
  tested.handle.session.tell('The build is done.');
  tested.opened[0].sink.heard('Hello?');
  await tested.wait(LATE_MS * 3);
  assert.equal(tested.opened.length, 1);
  tested.s.voices.stop();
});

test('a socket\'s newer model that announces an answer, even with its words, but sends no sound is as silent as before', async () => {
  const { s, opened, wait } = await newerSocket();
  opened[0].sink.heard('What is new?');
  await wait(1_000);
  opened[0].sink.answerStarted();
  opened[0].sink.said('All green.');
  opened[0].sink.answerDone();
  await wait(LATE_MS - 1_000);
  assert.deepEqual(opened.map((one) => one.model), [NEWER, CONFIG.model]);
  assert.deepEqual(opened[1].did, ['user: What is new?']);
  s.voices.stop();

  const left = await newerSocket();
  left.opened[0].sink.heard('What is new?');
  left.opened[0].sink.answerStarted();
  await left.wait(MUTE_MS);
  left.s.voices.end(CALL);
  assert.ok(left.s.voices.refused.has(ACCOUNT.id, NEWER), 'who hangs up on it gets the tested one next time');
  left.s.voices.stop();
});

test('a cough after the question does not hold the tested model back; a long sentence whose words come late is waited for', async () => {
  const cough = await newerSocket();
  cough.opened[0].sink.heard('What is new?');
  await cough.wait(2_500);
  cough.opened[0].sink.speechStarted();
  await cough.wait(300);
  cough.opened[0].sink.speechEnded?.();
  await cough.wait(LATE_MS - 2_500 - 1);
  assert.equal(cough.opened.length, 1);
  await cough.wait(1);
  assert.equal(cough.opened.length, 2, 'six seconds and the cough, not thirty');
  cough.s.voices.stop();

  const { s, opened, wait } = await newerSocket();
  const { sink } = opened[0];
  sink.speechStarted();
  await wait(400);
  sink.speechEnded?.();
  sink.heard('Hi.');
  await wait(300);
  sink.speechStarted();
  await wait(1_000);
  sink.heardPartial?.('So this is'); // the first words come mid-sentence, and then none for long
  await wait(LATE_MS * 2);
  assert.equal(opened.length, 1, 'they still speak');
  sink.speechEnded?.();
  sink.heard('So this is what I want, and more.');
  await wait(LATE_MS - 1);
  assert.equal(opened.length, 1, 'the whole wait begins when they are done');
  await wait(1);
  assert.equal(opened.length, 2);
  assert.deepEqual(opened[1].did, ['user: Hi. So this is what I want, and more.']);
  s.voices.stop();
});

test('a socket\'s newer model that answers while the tested one opens keeps the call', async () => {
  let open!: () => void;
  const { s, opened, handle, ended, wait } = await newerSocket(() => new Promise((resolve) => { open = resolve; }));
  opened[0].sink.heard('What is new?');
  await wait(LATE_MS);
  assert.equal(opened.length, 2);
  opened[0].sink.audio(new Uint8Array(2));
  open();
  await settled();
  assert.deepEqual([opened[0].did, opened[1].did], [[], ['close']]);
  await wait(RENEW_MS * 2);
  assert.deepEqual(ended, []);
  assert.equal(handle.model, NEWER);
  s.voices.stop();
});

test('a silent socket voice whose tested model does not open ends with one reason; a hang-up meanwhile leaves nothing open', async () => {
  const failed = await newerSocket(async () => { throw new Error('no network'); });
  failed.opened[0].sink.heard('What is new?');
  await failed.wait(LATE_MS);
  assert.equal(failed.ended.length, 1, 'at once');
  await failed.wait(RENEW_MS);
  assert.equal(failed.ended.length, 1);
  assert.equal(failed.s.voices.sessionOf(CALL), undefined);
  assert.deepEqual(failed.opened[0].did, ['close']);

  let open!: () => void;
  const left = await newerSocket(() => new Promise((resolve) => { open = resolve; }));
  left.opened[0].sink.heard('What is new?');
  await left.wait(LATE_MS);
  left.handle.close();
  open();
  await settled();
  assert.deepEqual(left.opened.map((one) => one.did), [['close'], ['close']]);
  assert.equal(left.ended.length, 1);
  left.s.voices.stop();
});
