// Isolated RPCs + a synthetic microphone and Live ear. No invitations, audio
// provider, real room or contact.
// Owns: permission and handover from one transcript source to another.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { pcm16Wav } from '../../../src/shared/voice/wav.ts';
import { newId, HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RoomSpeech } from '../../../src/runtime/calls/topics/speech-line.ts';
import type { SpeechReply } from '../../../src/shared/model/room-speech.ts';
import { createCompanyRoom, COMPANY_ROOM_ID } from '../../../src/runtime/chat/company-room.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { ownerPersonId } from '../../../src/runtime/calls/call-row.ts';
import { liveOf } from '../../../src/runtime/calls/live/live-wiring.ts';
import { micTurns } from '../../../src/runtime/calls/live/mic-turns.ts';
import { registerRoomSpeech } from '../../../src/runtime/rpc/handlers/calls-room-speech.ts';
import { callDevice } from '../../../src/runtime/rpc/handlers/calls.ts';
import { register as app } from '../../../src/runtime/rpc/handlers/app.ts';
import { register as files } from '../../../src/runtime/rpc/handlers/files.ts';
import { HandlerTable } from '../../../src/runtime/rpc/table.ts';
import { OWNER, TestClient, rpcFixture } from '../rpc/s1-helpers.ts';
import { MIC_LOUD } from '../../../src/shared/model/call-voice-keys.ts';
import { register as voiceMethods } from '../../../src/runtime/rpc/handlers/calls-voice.ts';
import { voiceCallsOf } from '../../../src/runtime/calls/voice/wiring.ts';
import { LiveSideband, CODEX_LIVE_MODEL } from '../../../src/runtime/calls/voice/live-webrtc.ts';
import { fakeConnect } from './fake-socket.ts';
import { fakeSession, VOICE } from './live-fixture.ts';

type Sink = ReturnType<NonNullable<ReturnType<typeof liveOf>>['hub']['attachVoice']>;

function setup(t: TestContext) {
  const lines: RoomSpeech[] = [];
  const table = new HandlerTable();
  registerRoomSpeech(table, (_, line) => lines.push(line), callDevice);
  voiceMethods(table);
  app(table);
  files(table);
  const f = rpcFixture({ table });
  const s = f.services;
  Object.assign(s, { secrets: { redact: (x: string) => x } });
  let jobs = 0;
  let index = 0;
  const answer = { by: 'plan' as string | undefined, text: 'A new topic' };
  Object.assign(f.extras, { voice: { transcribe: async () => { jobs++; return { ...answer }; } } });
  createCompanyRoom(f);
  const { log } = createCalls(s);
  t.after(() => { stopCalls(s); f.cleanup(); });
  const conversationId = COMPANY_ROOM_ID;
  const personId = ownerPersonId(s);
  const callId = log.start(conversationId, { key: 'pc', name: 'PC', personId, stay: 'testing' });
  const chatRef = f.chats.get(conversationId)!.chatRef!;
  const owner = new TestClient(f.server, OWNER);
  const base = { conversationId, callId, ticket: newId('msg') };
  const method = 'calls.roomSpeech';
  const allow = { ...base, action: 'allow', chatRef };
  /** The newest stamp each page has read. */
  const read = new Map<string, number>();
  const reads = (ticket: string, { stamp, ...rest }: SpeechReply) => {
    if (stamp) read.set(ticket, stamp);
    return rest;
  };
  const join = async (of: { ticket?: string } = {}) => reads(of.ticket ?? base.ticket, await owner.call<SpeechReply>(method, { ...allow, ...of }));
  const stop = () => owner.call(method, { ...base, action: 'stop' });
  const voice = (socket = false) => liveOf(s)!.hub.attachVoice(callId, socket ? { ...fakeSession(), transport: 'socket' } : fakeSession(),
    socket ? { ...VOICE, transport: 'socket' } : { ...VOICE, engine: 'codex-live', model: CODEX_LIVE_MODEL });
  Object.assign(voiceCallsOf(s)!, { relayed: () => undefined });
  /** The page heard somebody at its microphone. */
  const mic = (client = owner) => client.call('calls.voiceEvents', { callId, events: [{ type: MIC_LOUD }] });
  /** The page's word that it still shares; it names the newest reply it has read. */
  const here = async (more: { mark?: number; quiet?: boolean; ticket?: string; stamp?: number } = {}, client = owner) => {
    const ticket = more.ticket ?? base.ticket;
    const stamp = read.get(ticket);
    return reads(ticket, await client.call<SpeechReply>(method, { ...base, action: 'here', ...(stamp ? { stamp } : {}), ...more }));
  };
  /** As the page does: its word every few seconds, and at once for a sentence it is told of. */
  const beat = async (of: { ticket?: string } = {}) => {
    const told = await here({ ...of, quiet: true });
    return told.mark ? here({ ...of, mark: told.mark }) : told;
  };
  /** Shared, quiet since then, and a turn that may have been open at the tap is over. */
  const ready = async (sink: Sink) => { await join(); await beat(); sink.inputTurnDone?.(); };
  const says = (sink: Sink, words: string) => { sink.speechStarted(); sink.heard(words, 'person-mic'); };
  const texts = () => lines.map((line) => line.text);
  const upload = async (client = owner) => {
    const { file } = await client.call<{ file: { id: string } }>('files.uploadChunk', {
      conversationId, chatRef, uploadId: newId('up'), index: 0, final: true,
      name: 'Utterance.wav', mime: 'audio/wav', dataBase64: Buffer.from(pcm16Wav([Uint8Array.of(++index, 0)])).toString('base64'),
    });
    return file.id;
  };
  const hear = (fileId: string) => owner.call('voice.transcribe', { fileId, live: true, roomTicket: base.ticket });
  const final = (fileId: string, client = owner) => client.call(method, { ...base, action: 'final', fileId });
  const dictate = async (fileId?: string) => {
    const id = fileId ?? await upload();
    await hear(id);
    return final(id);
  };
  return { f, log, lines, answer, jobs: () => jobs, personId, owner, base, method, allow, read, join, stop, voice, mic, here, beat, ready, says, texts, upload, hear, final, dictate };
}

/** The call's voice as the provider reports it. */
function sideband(c: ReturnType<typeof setup>, t: TestContext) {
  const { connect, last } = fakeConnect();
  const session = new LiveSideband({
    route: { engine: 'codex-live', dialect: 'codex', model: CODEX_LIVE_MODEL, headers: {}, secrets: [] },
    callId: 'rtc_1', events: c.voice(), connect, instructions: 'Test',
  });
  const socket = last();
  socket.emit('open');
  t.after(() => session.close());
  const feed = (event: Record<string, unknown>) => socket.message(event);
  const over = (role: string, transcript: string) => feed({ type: 'session.turn.done', turn: { role, transcript } });
  return {
    feed,
    input: (delta: string) => feed({ type: 'session.input_transcript.delta', delta }),
    done: (transcript: string) => over('user', transcript),
    begins: () => feed({ type: 'session.turn.created', turn: { role: 'assistant' } }),
    speaks: (delta: string) => feed({ type: 'session.output_transcript.delta', delta }),
    answers: (transcript: string) => over('assistant', transcript),
  };
}

test('no AI: opt in, use only the ordinary included dictation after echo acceptance, once', async (t) => {
  const c = setup(t);
  const before = await c.upload();
  assert.deepEqual(await c.join(), { active: true });
  assert.equal(c.jobs(), 0);
  const id = await c.upload();
  await c.hear(id);
  assert.equal(c.lines.length, 0, 'not yet accepted by the page');
  await c.final(id);
  await c.final(id);
  assert.equal(c.jobs(), 1);
  assert.equal(c.lines.length, 1);
  assert.equal(c.lines[0]!.personId, c.personId);
  assert.equal(c.lines[0]!.text, c.answer.text);
  await c.dictate(before);
  for (const by of ['service', 'listener', 'linked', undefined]) {
    c.answer.by = by;
    await c.dictate();
  }
  assert.equal(c.lines.length, 1, 'no pre-consent, paid, remote or cached transcript');
  c.answer.by = 'local';
  await c.dictate();
  assert.equal(c.lines.length, 2, 'a real repeat on the same source is a new utterance');
  const pending = await c.upload();
  await c.hear(pending);
  await c.stop();
  assert.equal(c.lines[0]!.signal?.aborted, true);
  await c.final(pending);
  assert.equal(c.lines.length, 2);
});

test('one connection, one running call, no submitted words and no other device’s files', async (t) => {
  const c = setup(t);
  const cli = new TestClient(c.f.server, { kind: 'owner' });
  await assert.rejects(cli.call(c.method, c.allow));
  await assert.rejects(c.owner.call(c.method, { ...c.allow, text: 'pasted' }));
  await assert.rejects(c.owner.call(c.method, { ...c.allow, chatRef: 'wrong' }));
  assert.deepEqual(await c.owner.call(c.method, { ...c.allow, callId: 'old' }), { active: false });
  await c.join();
  const other = new TestClient(c.f.server, OWNER);
  assert.deepEqual(await other.call(c.method, c.allow), { active: false });
  await c.dictate(await c.upload(other));
  const take = await c.upload();
  await c.hear(take);
  await c.final(take, other);
  assert.equal(c.lines.length, 0);
  await c.final(take);
  assert.equal(c.lines.length, 1);
  c.owner.detach();
  assert.equal(c.lines[0]!.signal?.aborted, true);
});

test('Live takes over: discard the pending dictation, skip repeats, mixed audio and partials', async (t) => {
  const c = setup(t);
  await c.join();
  await c.dictate();
  const late = await c.upload();
  await c.hear(late);
  const sink = c.voice();
  await c.final(late);
  await c.beat();
  sink.inputTurnDone?.();
  await c.mic();
  sink.speechStarted();
  sink.heard('A NEW topic!', 'person-mic');
  sink.speechStarted();
  sink.heard('This app is not a person', 'app:mix');
  sink.speechStarted();
  sink.heardPartial('more words', 'person-mic');
  await c.beat();
  assert.equal(c.lines.length, 1);
  sink.heard('More words on the subject.', 'person-mic');
  await c.beat();
  assert.deepEqual(c.texts(), ['A new topic', 'More words on the subject.']);
  assert.equal(c.jobs(), 2, 'Live starts no job');
  c.f.chats.update(COMPANY_ROOM_ID, { settings: { roomMatching: false } }, HUMAN_ID);
  assert.equal(c.lines[1]!.signal?.aborted, true);
  sink.speechStarted();
  sink.heard('room is off', 'person-mic');
  assert.deepEqual(await c.beat(), { active: false });
  assert.equal(c.lines.length, 2);
});

test('a Live turn must start and finish inside one consent', async (t) => {
  const c = setup(t);
  const sink = c.voice();
  sink.speechStarted();
  await c.join();
  await c.beat();
  sink.heard('not yet', 'person-mic');
  sink.inputTurnDone?.();
  await c.mic();
  sink.speechStarted();
  await c.stop();
  await c.join();
  await c.beat();
  sink.heard('too late', 'person-mic');
  await c.mic();
  c.says(sink, 'delta delayed until after re-grant');
  sink.inputTurnDone?.();
  await c.mic(new TestClient(c.f.server, OWNER));
  c.says(sink, 'no local mic');
  await c.mic();
  c.says(sink, 'fresh turn');
  sink.heard('replay', 'person-mic');
  await c.beat();
  assert.deepEqual(c.texts(), ['fresh turn']);
  assert.equal(c.jobs(), 0);
});

test('what was being said at the tap goes nowhere: the microphone is quiet first, then one more turn passes', async (t) => {
  const c = setup(t);
  const sink = c.voice();
  await c.join();
  sink.inputTurnDone?.(); // a turn from before the tap
  await c.mic(); // a noise, or the sentence that is still going on
  c.says(sink, 'begun before the tap');
  assert.deepEqual(await c.here(), { active: true }, 'nothing waits');
  await c.here({ quiet: true });
  await c.mic();
  c.says(sink, 'its transcript may come this late');
  assert.deepEqual(await c.here(), { active: true });
  sink.inputTurnDone?.();
  await c.mic();
  c.says(sink, 'begun after it');
  await c.beat();
  assert.deepEqual(c.texts(), ['begun after it']);
});

test('a sentence from Live goes out only when the page that shares was told of it and still shares', async (t) => {
  const c = setup(t);
  const sink = c.voice();
  await c.ready(sink);
  await c.mic();
  c.says(sink, 'one');
  c.says(sink, 'two');
  assert.deepEqual(await c.here(), { active: true, mark: 2 });
  assert.deepEqual(c.texts(), [], 'a word said before the page knew of it');
  assert.deepEqual(await c.here({ mark: 2 }, new TestClient(c.f.server, OWNER)), { active: false });
  assert.deepEqual(await c.here({ mark: 2, ticket: newId('msg') }), { active: false });
  assert.deepEqual(c.texts(), []);
  assert.deepEqual(await c.here({ mark: 1 }), { active: true, mark: 2 });
  assert.deepEqual(c.texts(), ['one']);
  assert.deepEqual(await c.here({ mark: 2 }), { active: true });
  assert.deepEqual(await c.here({ mark: 2 }), { active: true });
  assert.deepEqual(c.texts(), ['one', 'two'], 'once');

  await c.mic();
  c.says(sink, 'the page fell asleep');
  const { mark: slept } = await c.here();
  assert.ok(slept);
  c.f.clock.advance(10_000);
  await c.here({ mark: slept });
  await c.mic();
  c.says(sink, 'the voice ended first');
  const { mark: moved } = await c.here();
  assert.ok(moved);
  sink.closed();
  await c.here({ mark: moved });
  const next = c.voice();
  next.inputTurnDone?.();
  await c.mic();
  c.says(next, 'opted out');
  const { mark: over } = await c.here();
  assert.ok(over);
  await c.stop();
  assert.deepEqual(await c.here({ mark: over }), { active: false });
  assert.deepEqual(c.texts(), ['one', 'two']);
});

test('the agent\'s voice out of the loudspeaker is not the person: not while it answers, not after; the sentence it answers is', async (t) => {
  const c = setup(t);
  const sink = c.voice();
  const answer = 'I can show you the numbers for March';
  await c.ready(sink);
  await c.mic();
  c.says(sink, 'Show me the numbers.');
  sink.answerStarted();
  await c.mic(); // the loudspeaker is loud in a pause of the voice
  c.says(sink, answer);
  await c.beat(); // the answer goes on, nobody knows its words yet
  assert.deepEqual(c.texts(), ['Show me the numbers.']);
  sink.said(`${answer} and for April.`, { words: 11 });
  sink.answerDone();
  c.says(sink, 'what was heard during the answer vouches for nothing after it');
  await c.mic();
  c.says(sink, answer);
  await c.beat();
  assert.deepEqual(c.texts(), ['Show me the numbers.']);
  await c.mic();
  c.says(sink, 'We meet on Tuesday at noon');
  const { mark } = await c.here();
  sink.answerStarted();
  sink.said('We meet on Tuesday at noon.', { words: 6 }); // known only after the line, before the page's word
  sink.answerDone();
  await c.here({ mark });
  await c.mic();
  c.says(sink, 'Who else plans a trip?');
  await c.beat();
  assert.deepEqual(c.texts(), ['Show me the numbers.', 'Who else plans a trip?']);
});

test('a turn that an agent\'s voice begins or ends in goes nowhere: part of it may be that voice, also another agent\'s own', async (t) => {
  const c = setup(t);
  const sink = c.voice();
  const { hub } = liveOf(c.f.services)!;
  const turns = micTurns(hub, hub.entry(c.base.callId)!, () => undefined)!;
  await c.ready(sink);
  await c.mic();
  sink.speechStarted();
  turns.talks('ag_ben', true); // his mouth's sink says so (voice-events.ts)
  sink.heard('a sentence Ben talks into', 'person-mic');
  turns.talks('ag_ben', false);
  await c.beat();
  assert.deepEqual(c.texts(), []);
  sink.answerStarted();
  await c.mic(); // the loudspeaker is loud in a pause of the voice
  sink.speechStarted();
  sink.answerDone();
  sink.heard('the end of the answer, written otherwise than it was said', 'person-mic');
  await c.beat();
  assert.deepEqual(c.texts(), []);
  await c.mic();
  c.says(sink, 'the person, after both');
  await c.beat();
  assert.deepEqual(c.texts(), ['the person, after both']);
});

test('a voice that is replaced or closed in the middle of its answer does not hold up sharing', async (t) => {
  const c = setup(t);
  const first = c.voice();
  await c.ready(first);
  first.answerStarted();
  const second = c.voice();
  first.closed();
  second.inputTurnDone?.();
  await c.mic();
  c.says(second, 'after the change');
  await c.beat();
  assert.deepEqual(c.texts(), ['after the change']);
  second.answerStarted();
  first.answerDone(); // late
  await c.mic();
  c.says(second, 'the new voice still answers');
  await c.beat();
  second.closed();
  const third = c.voice();
  third.inputTurnDone?.();
  await c.mic();
  c.says(third, 'after the end');
  await c.beat();
  assert.deepEqual(c.texts(), ['after the change', 'after the end']);
});

test('a second person at this microphone: no line of it is the first one\'s word, also one that waits', async (t) => {
  const c = setup(t);
  const sink = c.voice();
  await c.ready(sink);
  await c.mic();
  c.says(sink, 'said by a visitor');
  const { mark } = await c.here();
  assert.ok(mark);
  const { hub } = liveOf(c.f.services)!;
  Object.assign(micTurns(hub, hub.entry(c.base.callId)!, () => undefined)!, { alone: () => false }); // turn-speakers.test.ts: when
  await c.here({ mark });
  assert.deepEqual(c.texts(), []);
});

test('Live to dictation: no duplicate when the same words arrive across the handover; hang-up aborts work', async (t) => {
  const c = setup(t);
  const sink = c.voice();
  await c.ready(sink);
  await c.mic();
  c.says(sink, 'A new topic.');
  await c.beat();
  sink.closed();
  await c.dictate();
  c.answer.text = 'Another question';
  await c.dictate();
  assert.deepEqual(c.texts(), ['A new topic.', 'Another question']);
  c.log.end(c.base.callId, 'pc');
  assert.equal(c.lines[1]!.signal?.aborted, true);
  assert.deepEqual(await c.join(), { active: false });
});

test('withdrawing consent while dictation runs discards its result even after opting in again', async (t) => {
  const c = setup(t);
  await c.join();
  const id = await c.upload();
  const started = Promise.withResolvers<void>();
  const result = Promise.withResolvers<{ text: string; by: string }>();
  Object.assign(c.f.extras, { voice: { transcribe: () => { started.resolve(); return result.promise; } } });
  const hearing = c.hear(id);
  await started.promise;
  await c.stop();
  await c.join();
  result.resolve({ text: 'Not for matching', by: 'plan' });
  await hearing;
  await c.final(id);
  assert.equal(c.lines.length, 0);
});

test('Live 1.2: opt in before a delayed transcript arrives; skip its entire split turn, then require a fresh mic', async (t) => {
  const c = setup(t);
  const live = sideband(c, t);
  await c.join();
  await c.beat();
  await c.mic();
  live.input('first half');
  live.begins();
  await c.mic();
  live.input('second half');
  live.done('first half second half');
  live.answers('The answer.');
  live.input('no new microphone activity');
  live.done('no new microphone activity');
  await c.beat();
  assert.equal(c.lines.length, 0);
  await c.mic();
  live.input('inside');
  live.done('inside the new turn');
  await c.beat();
  assert.deepEqual(c.texts(), ['inside the new turn']);
  assert.equal(c.jobs(), 0);
});

test('Live 1.2: a question handed on in the middle of a turn does not end the turn', async (t) => {
  const c = setup(t);
  const live = sideband(c, t);
  live.input('said before the tap,');
  await c.join();
  await c.beat();
  live.feed({ type: 'session.delegation.created', item: { id: 'item_1', content: [{ type: 'input_text', text: 'said before the tap,' }] } });
  await c.mic();
  live.input('and its rest');
  live.done('said before the tap, and its rest');
  await c.beat();
  assert.equal(c.lines.length, 0);
  await c.mic();
  live.input('a new turn');
  live.done('a new turn');
  await c.beat();
  assert.deepEqual(c.texts(), ['a new turn']);
});

test('Live 1.2: a long answer the microphone hears goes nowhere, however the provider splits it', async (t) => {
  const c = setup(t);
  const live = sideband(c, t);
  await c.join();
  await c.beat();
  live.done('before');
  await c.mic();
  live.input('Tell me about the trip.');
  live.begins(); // the person's turn has no end yet
  live.speaks('We leave on Friday morning');
  await c.mic();
  live.input('We leave on');
  live.speaks(' and come back on Sunday');
  await c.beat();
  live.input(' Friday morning');
  live.done('Tell me about the trip. We leave on Friday morning');
  await c.beat();
  live.answers('We leave on Friday morning and come back on Sunday');
  await c.beat();
  assert.deepEqual(c.texts(), ['Tell me about the trip.']);
});

test('unordered socket transcripts never arm matching or open the dictation fallback', async (t) => {
  const c = setup(t);
  const sink = c.voice(true);
  assert.deepEqual(await c.join(), { active: false });
  sink.inputTurnDone?.();
  await c.mic();
  c.says(sink, 'not allowed');
  assert.deepEqual(await c.beat(), { active: false });
  await c.dictate();
  assert.equal(c.lines.length, 0);
});

test('a phone keeps its link when the page on it is gone: nothing more goes out, and a newer tap replaces the older one', async (t) => {
  const c = setup(t);
  const sink = c.voice();
  const newer = { ticket: newId('msg') };
  await c.ready(sink);
  await c.mic();
  c.says(sink, 'shared');
  await c.beat();
  await c.mic();
  c.says(sink, 'the page is gone and its stop never came');
  assert.deepEqual(await c.join(newer), { active: true }, 'the older choice on this link does not block the newer one');
  assert.equal(c.lines[0]!.signal?.aborted, true);
  assert.deepEqual(await c.stop(), { active: false }); // the older page's stop, late
  assert.deepEqual(await c.here({ mark: 2, quiet: true }), { active: false }); // and its word
  assert.deepEqual(await c.here(newer), { active: true }, 'both change nothing for the newer one');
  sink.inputTurnDone?.();
  await c.mic();
  c.says(sink, 'only the older page heard a quiet moment');
  assert.deepEqual(await c.here({ ...newer, mark: 2 }), { active: true });
  await c.beat(newer);
  sink.inputTurnDone?.();
  await c.mic();
  c.says(sink, 'the newer choice');
  await c.beat(newer);
  assert.deepEqual(c.texts(), ['shared', 'the newer choice']);
});

test('a long turn stays shared; one that begins 5 s after the last voice at this microphone is not from it', async (t) => {
  const c = setup(t);
  const sink = c.voice();
  await c.ready(sink);
  await c.mic();
  sink.speechStarted();
  c.f.clock.advance(120_000);
  sink.heard('a long thought', 'person-mic');
  await c.beat();
  assert.deepEqual(c.texts(), ['a long thought']);
  await c.mic();
  sink.inputTurnDone?.();
  c.says(sink, 'a next turn, and nobody at this microphone since the last one');
  await c.beat();
  assert.equal(c.lines.length, 1);
  await c.mic();
  c.f.clock.advance(5_000);
  c.says(sink, 'heard somewhere else');
  await c.beat();
  assert.equal(c.lines.length, 1);
});

test('a stop, and nothing else of sharing, is heard on a connection with every request slot taken', async (t) => {
  const c = setup(t);
  await c.join();
  await c.dictate();
  assert.equal(c.lines.length, 1);
  const take = await c.upload();
  Object.assign(c.f.extras, { voice: { transcribe: () => new Promise(() => {}) } });
  const hear = () => c.owner.request('voice.transcribe', { fileId: take, live: true });
  for (let open = 0; open < 64; open++) void hear();
  assert.equal((await hear()).error?.code, 'rate_limited');
  for (const params of [c.allow, { ...c.base, action: 'final', fileId: take }, { ...c.base, action: 'here' }]) {
    assert.equal((await c.owner.request(c.method, params)).error?.code, 'rate_limited', params.action);
  }
  assert.equal(c.lines[0]!.signal?.aborted, false);
  assert.deepEqual(await c.stop(), { active: false });
  assert.equal(c.lines[0]!.signal?.aborted, true);
});

test('public Live never says where a turn ends: no sharing from it, and no second transcription in its place', async (t) => {
  const c = setup(t);
  await c.join();
  await c.dictate();
  assert.equal(c.lines.length, 1);
  const sink = liveOf(c.f.services)!.hub.attachVoice(c.base.callId, fakeSession(), { ...VOICE, engine: 'gpt-live' });
  assert.equal(c.lines[0]!.signal?.aborted, true, 'its arrival ends the permission');
  assert.deepEqual(await c.here(), { active: false }, 'and the page hears so');
  assert.deepEqual(await c.join(), { active: false });
  sink.inputTurnDone?.();
  await c.mic();
  c.says(sink, 'through public Live');
  assert.deepEqual(await c.beat(), { active: false });
  await c.dictate();
  assert.equal(c.lines.length, 1);
});

test('words that went on stand only while the page still says that it shares', async (t) => {
  const c = setup(t);
  const sink = c.voice();
  const stands = () => c.lines.at(-1)!.still!();
  await c.ready(sink);
  await c.mic();
  c.says(sink, 'Who knows about flood gates?');
  await c.beat();
  assert.equal(c.lines.length, 1);
  c.f.clock.advance(4_999);
  assert.equal(stands(), true);
  c.f.clock.advance(1);
  assert.equal(stands(), false, 'a page that is gone never said so');
  assert.equal(c.lines[0]!.signal?.aborted, false);
  await c.here();
  assert.equal(stands(), false, 'it names a reply from 5 s ago: this word may have been that long on its way');
  await c.here();
  assert.equal(stands(), true, 'it was only asleep');
  sink.closed();
  c.f.clock.advance(5_000);
  await c.dictate();
  assert.equal(c.lines.length, 2);
  assert.equal(stands(), false, 'a finished take names no reply');
  await c.here();
  await c.here();
  assert.equal(stands(), true);
  await c.stop();
  assert.equal(stands(), false);
});

test('a page\'s late word counts from the reply it names, not from its arrival', async (t) => {
  const c = setup(t);
  const stands = () => c.lines.at(-1)!.still!();
  await c.join();
  await c.dictate();
  assert.equal(c.lines.length, 1, 'words said before the first echo wait too');
  assert.equal(stands(), false, 'nothing shows yet that the page read the permission');
  await c.here();
  assert.equal(stands(), true);
  const old = c.read.get(c.base.ticket)!;
  c.f.clock.advance(3_000);
  await c.here();
  c.f.clock.advance(3_000);
  assert.equal(stands(), false, 'the word at 3 s named a reply from 0 s');
  await c.here({ stamp: old });
  assert.equal(stands(), false, 'named once already');
  for (const stamp of [old + 50, 1]) {
    await c.here({ stamp });
    assert.equal(stands(), false, 'never given out, or older than one it named');
  }
  await c.owner.call(c.method, { ...c.base, action: 'here' });
  assert.equal(stands(), false, 'a word that names nothing');
  await c.here();
  assert.equal(stands(), true);
});

test('two replies on the way: the later one named stands, also when a word that names the earlier one comes after it', async (t) => {
  const c = setup(t);
  const stands = () => c.lines.at(-1)!.still!();
  /** The page's word, and the stamp of the reply to it. */
  const word = async (stamp?: number) => (await c.owner.call<SpeechReply>(c.method, { ...c.base, action: 'here', ...(stamp ? { stamp } : {}) })).stamp!;
  await c.join();
  await c.dictate();
  const earlier = await word();
  c.f.clock.advance(3_000);
  const later = await word();
  await word(later);
  c.f.clock.advance(3_000);
  assert.equal(stands(), true);
  await word(earlier);
  assert.equal(stands(), true, 'the page was there 3 s ago, whatever arrives late');
  c.f.clock.advance(2_000);
  assert.equal(stands(), false);
});

test('only the last 16 replies wait to be named', async (t) => {
  const c = setup(t);
  const stands = () => c.lines.at(-1)!.still!();
  await c.join();
  await c.dictate();
  const first = c.read.get(c.base.ticket)!;
  for (let i = 0; i < 16; i++) await c.owner.call(c.method, { ...c.base, action: 'here' });
  await c.owner.call(c.method, { ...c.base, action: 'here', stamp: first });
  assert.equal(stands(), false);
  await c.owner.call(c.method, { ...c.base, action: 'here', stamp: first + 2 });
  assert.equal(stands(), true);
});

test('a take the page finishes after 10 s goes nowhere, also when this PC slept and no timer ran', async (t) => {
  for (const [passed, texts] of [[9_999, ['A new topic']], [10_000, []]] as const) {
    const c = setup(t);
    await c.join();
    const take = await c.upload();
    await c.hear(take);
    c.f.clock.advance(passed);
    await c.final(take);
    assert.deepEqual(c.texts(), texts);
  }
});

test('a page that closed long ago: its last word, stuck on the way, answers no question', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const c = setup(t);
  const pass = (ms: number) => { c.f.clock.advance(ms); t.mock.timers.tick(ms); };
  await c.join();
  await c.dictate();
  for (let i = 0; i < 5; i++) { pass(1_000); await c.here(); }
  const last = c.read.get(c.base.ticket)!;
  pass(7_000); // it sent one more word at 6 s and closed; at 12 s the words are due
  const { still, again } = c.lines[0]!;
  assert.equal(still!(), false);
  const asked = again!();
  pass(100);
  await c.owner.call(c.method, { ...c.base, action: 'here', stamp: last });
  assert.equal(still!(), false);
  pass(4_900);
  assert.equal(await asked, false);
});

test('a clock set back, or one that stood, does not make a silent page look near', async (t) => {
  let passed = 0;
  const real = performance.now.bind(performance);
  t.mock.method(performance, 'now', () => real() + passed);
  const c = setup(t);
  const stands = () => c.lines.at(-1)!.still!();
  await c.join();
  await c.dictate();
  await c.here();
  assert.equal(stands(), true);
  passed += 8_000;
  c.f.clock.advance(2_000); // 8 s went by, and the clock was set back 6 s meanwhile
  assert.equal(stands(), false);
  await c.here();
  await c.here();
  assert.equal(stands(), true);
  c.f.clock.advance(-1);
  assert.equal(stands(), false, 'the page\'s last word lies ahead now');
  await c.here();
  await c.here();
  assert.equal(stands(), true);
  c.f.clock.advance(5_000);
  assert.equal(stands(), false, 'the other clock stood, the PC slept');
});

test('on a line that takes a second there and back a page that shares is never taken for gone', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const c = setup(t);
  await c.join();
  await c.dictate();
  const settled = async () => { for (let i = 0; i < 5; i++) await new Promise<void>((done) => setImmediate(done)); };
  const pass = (ms: number) => { c.f.clock.advance(ms); t.mock.timers.tick(ms); };
  pass(1_500);
  await c.here();
  // The reply is half a second on its way, the page waits one, and its word is half a second on its way.
  for (let i = 0; i < 3; i++) {
    let there: boolean | undefined;
    const line = c.lines[0]!;
    void line.again!().then((answer) => { there = answer; });
    for (let round = 0; round < 2; round++) {
      pass(1_999);
      assert.equal(line.still!(), true);
      pass(1);
      await c.here();
    }
    await settled();
    assert.equal(there, true);
  }
});

test('asked anew, only an echo of a later reply counts: a stop, a lost link or 5 s of silence is a no', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const c = setup(t);
  await c.join();
  await c.dictate();
  const again = () => {
    const asked = { answer: undefined as boolean | undefined };
    void c.lines.at(-1)!.again!().then((there) => { asked.answer = there; });
    return asked;
  };
  const settled = async () => { for (let i = 0; i < 5; i++) await new Promise<void>((done) => setImmediate(done)); };
  await c.here();
  const [first, second] = [again(), again()];
  t.mock.timers.tick(4_999);
  await settled();
  assert.equal(first.answer, undefined, 'its word from just before the question proves nothing');
  await c.here();
  await settled();
  assert.equal(first.answer, undefined, 'it names a reply from before the question: it may have left before it too');
  await c.here();
  await settled();
  assert.deepEqual([first.answer, second.answer], [true, true]);
  const take = await c.upload();
  await c.hear(take);
  const silent = again();
  await c.final(take);
  await settled();
  assert.equal(silent.answer, undefined, 'a finished take names no reply');
  t.mock.timers.tick(5_000);
  await settled();
  assert.equal(silent.answer, false, 'gone without a goodbye');
  await c.here();
  await settled();
  assert.equal(silent.answer, false);
  const late = again();
  await c.here();
  c.f.clock.advance(5_000); // this PC slept, and its timers with it
  await c.here();
  await settled();
  assert.equal(late.answer, false, 'an answer after 5 s is none, also when the timer has not run yet');
  const stopped = again();
  await c.stop();
  await settled();
  assert.equal(stopped.answer, false);
  const over = again();
  await settled();
  assert.equal(over.answer, false, 'nobody waits for a page that opted out');
  await c.join();
  await c.dictate();
  const lost = again();
  c.owner.detach();
  await settled();
  assert.equal(lost.answer, false);
});

test('two people known at this microphone: nobody shares for both, neither from Live nor from the dictation after it', async (t) => {
  const c = setup(t);
  const sink = c.voice();
  await c.ready(sink);
  await c.mic();
  c.says(sink, 'Who knows about flood gates?');
  await c.beat();
  assert.equal(c.lines[0]!.still!(), true);
  const { hub } = liveOf(c.f.services)!;
  Object.defineProperty(micTurns(hub, hub.entry(c.base.callId)!, () => undefined)!, 'several', { value: true }); // early-lines.test.ts: when
  assert.equal(c.lines[0]!.still!(), false, 'also what already waits for the next look at the room');
  assert.equal(c.lines[0]!.signal?.aborted, true);
  assert.deepEqual(await c.here(), { active: false });
  assert.deepEqual(await c.join(), { active: false });
  sink.closed();
  assert.deepEqual(await c.join(), { active: false });
  await c.dictate();
  assert.equal(c.lines.length, 1);
});

const roomAudio = (size = 9600, rate = 16000) => Buffer.from(pcm16Wav([new Uint8Array(size)], rate)).toString('base64');

function ordinary(t: TestContext) {
  const c = setup(t);
  const signals: AbortSignal[] = [];
  const voice = {
    canHearRoom: () => true,
    listen: async () => 'Only my microphone',
    hearRoom(_bytes: Uint8Array, signal: AbortSignal): Promise<string> {
      signals.push(signal);
      return voice.listen();
    },
  };
  Object.assign(c.f.extras, { voice: Object.assign(voice, c.f.extras.voice) });
  const turn = (epoch: number, wav = roomAudio(), client = c.owner) =>
    client.call<SpeechReply>(c.method, { ...c.base, action: 'turn', epoch, wav });
  return { ...c, voiceSource: voice, signals, turn };
}

test('sharing alone: the PC hears once and waits for this page to acknowledge the redacted line', async t => {
  const c = ordinary(t);
  Object.assign(c.f.services, { secrets: { redact: () => 'redacted' } });
  const { turnEpoch: epoch } = await c.join();
  assert.ok(epoch);
  assert.deepEqual(await c.turn(epoch, roomAudio(), new TestClient(c.f.server, OWNER)), { active: false });
  await c.turn(epoch + 1);
  assert.equal(c.signals.length, 0);
  assert.deepEqual(await c.turn(epoch), { active: true });
  await c.turn(epoch);
  assert.equal(c.signals.length, 1);
  assert.equal(c.jobs(), 0);
  const { mark } = await c.here({ mark: 1 });
  assert.ok(mark);
  assert.deepEqual(c.texts(), [], 'the guess before the page knew the mark does not count');
  await c.here({ mark });
  await c.here({ mark });
  assert.deepEqual(c.texts(), ['redacted']);
  await c.stop();
  assert.ok(c.lines[0]!.signal?.aborted);
});

test('room turns accept only canonical, bounded, mono 16 kHz PCM16 without extra data', async t => {
  const c = ordinary(t);
  const { turnEpoch: epoch } = await c.join();
  assert.ok(epoch);
  const forged = Buffer.from(roomAudio(), 'base64');
  forged[22] = 2;
  for (const bad of [roomAudio(9598), roomAudio(9601), roomAudio(256002), roomAudio(260000), roomAudio(9600, 48000),
    forged.toString('base64'), roomAudio() + ' ', roomAudio() + 'AAAA']) await assert.rejects(c.turn(epoch, bad));
  await assert.rejects(c.turn(0));
  await assert.rejects(c.owner.call(c.method, { ...c.base, action: 'here', wav: roomAudio() }));
  assert.equal(c.signals.length, 0);
  await c.turn(epoch, roomAudio(256000));
  assert.equal(c.signals.length, 1);
});

test('Live takes the microphone mid-turn; no second hearing or stale turn on return', async t => {
  const c = ordinary(t);
  const { turnEpoch: epoch } = await c.join();
  assert.ok(epoch);
  const result = Promise.withResolvers<string>();
  const started = Promise.withResolvers<void>();
  c.voiceSource.listen = () => { started.resolve(); return result.promise; };
  const hearing = c.turn(epoch);
  await started.promise;
  await c.turn(epoch, roomAudio(10000));
  const live = c.voice();
  assert.equal((await c.here()).turnEpoch, undefined);
  assert.ok(c.signals[0]!.aborted);
  await c.turn(epoch);
  live.closed();
  const back = await c.here();
  assert.ok(back.turnEpoch && back.turnEpoch !== epoch);
  result.resolve('old words');
  await hearing;
  await c.turn(epoch);
  assert.equal(c.signals.length, 1);
  assert.equal((await c.here()).mark, undefined);
});

test('pending dictation wins; a late turn and a turn without an included route are ignored', async t => {
  const c = ordinary(t);
  const { turnEpoch: epoch } = await c.join();
  assert.ok(epoch);
  const id = await c.upload();
  await c.hear(id);
  assert.equal((await c.here()).turnEpoch, undefined);
  await c.final(id);
  const next = (await c.here()).turnEpoch;
  assert.ok(next && next !== epoch);
  await c.turn(epoch);
  c.f.clock.advance(5000);
  await c.turn(next);
  await c.here();
  await c.turn(next);
  c.voiceSource.canHearRoom = () => false;
  assert.equal((await c.here()).turnEpoch, undefined);
  assert.equal(c.signals.length, 0);
  assert.deepEqual(c.texts(), [c.answer.text]);
});

test('stop aborts hearing even when the provider ignores it; no words after consent is renewed', async t => {
  const c = ordinary(t);
  const { turnEpoch: epoch } = await c.join();
  assert.ok(epoch);
  const result = Promise.withResolvers<string>();
  const started = Promise.withResolvers<void>();
  c.voiceSource.listen = () => { started.resolve(); return result.promise; };
  const hearing = c.turn(epoch);
  await started.promise;
  await c.stop();
  assert.deepEqual(await hearing, { active: false });
  assert.ok(c.signals[0]!.aborted);
  assert.notEqual((await c.join()).turnEpoch, epoch);
  result.resolve('old permission');
  await c.turn(epoch);
  assert.equal(c.signals.length, 1);
  assert.equal((await c.here()).mark, undefined);
});
