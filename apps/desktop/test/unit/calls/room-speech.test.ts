// Isolated RPCs + a synthetic microphone and Live ear. No invitations, audio
// provider, real room or contact.
// Owns: permission and handover from one transcript source to another.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { pcm16Wav } from '../../../src/shared/voice/wav.ts';
import { newId, HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RoomSpeech } from '../../../src/runtime/calls/topics/speech-line.ts';
import { createCompanyRoom, COMPANY_ROOM_ID } from '../../../src/runtime/chat/company-room.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { ownerPersonId } from '../../../src/runtime/calls/call-row.ts';
import { liveOf } from '../../../src/runtime/calls/live/live-wiring.ts';
import { registerRoomSpeech } from '../../../src/runtime/rpc/handlers/calls-room-speech.ts';
import { callDevice } from '../../../src/runtime/rpc/handlers/calls.ts';
import { register as app } from '../../../src/runtime/rpc/handlers/app.ts';
import { register as files } from '../../../src/runtime/rpc/handlers/files.ts';
import { HandlerTable } from '../../../src/runtime/rpc/table.ts';
import { OWNER, TestClient, rpcFixture } from '../rpc/s1-helpers.ts';
import { fakeSession, VOICE } from './live-fixture.ts';

function setup(t: TestContext) {
  const lines: RoomSpeech[] = [];
  const table = new HandlerTable();
  registerRoomSpeech(table, (_, line) => lines.push(line), callDevice);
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
  const join = () => owner.call(method, allow);
  const stop = () => owner.call(method, { ...base, action: 'stop' });
  const voice = () => liveOf(s)!.hub.attachVoice(callId, fakeSession(), VOICE);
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
  return { f, log, lines, answer, jobs: () => jobs, personId, owner, base, method, allow, join, stop, voice, upload, hear, final, dictate };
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
  sink.speechStarted();
  sink.heard('A NEW topic!', 'person-mic');
  sink.speechStarted();
  sink.heard('This app is not a person', 'app:mix');
  sink.speechStarted();
  sink.heardPartial('more words', 'person-mic');
  assert.equal(c.lines.length, 1);
  sink.heard('More words on the subject.', 'person-mic');
  assert.deepEqual(c.lines.map((l) => l.text), ['A new topic', 'More words on the subject.']);
  assert.equal(c.jobs(), 2, 'Live starts no job');
  c.f.chats.update(COMPANY_ROOM_ID, { settings: { roomMatching: false } }, HUMAN_ID);
  assert.equal(c.lines[1]!.signal?.aborted, true);
  sink.speechStarted();
  sink.heard('room is off', 'person-mic');
  assert.equal(c.lines.length, 2);
});

test('a Live turn must start and finish inside one consent', async (t) => {
  const c = setup(t);
  const sink = c.voice();
  sink.speechStarted();
  await c.join();
  sink.heard('not yet', 'person-mic');
  sink.speechStarted();
  await c.stop();
  await c.join();
  sink.heard('too late', 'person-mic');
  sink.speechStarted();
  sink.heard('fresh turn', 'person-mic');
  sink.heard('replay', 'person-mic');
  assert.deepEqual(c.lines.map((l) => l.text), ['fresh turn']);
  assert.equal(c.jobs(), 0);
});

test('Live to dictation: no duplicate when the same words arrive across the handover; hang-up aborts work', async (t) => {
  const c = setup(t);
  const sink = c.voice();
  await c.join();
  sink.speechStarted();
  sink.heard('A new topic.', 'person-mic');
  sink.closed();
  await c.dictate();
  c.answer.text = 'Another question';
  await c.dictate();
  assert.deepEqual(c.lines.map((l) => l.text), ['A new topic.', 'Another question']);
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
