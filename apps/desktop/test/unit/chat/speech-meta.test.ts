// Spoken messages: messages.send `speech` is validated (chat/speech-meta.ts – source, live) into meta.via 'voice' +
// meta.speech; agents cannot attach speech; the context shows a line dictated whole in ⟦Diktat⟧ tags (c1), a call line with its
// note; a phone's RPC send works the same way. B-082: hidden marks beside the plain body (meta.marks).
// Owns: these assertions only. Never: real timers, engines or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from './harness.ts';
import { speechMeta, withSpeech } from '../../../src/runtime/chat/speech-meta.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { asSaid, fixture } from '../context/fixture.ts';
import { PHONE, TestClient, rpcFixture } from '../rpc/s1-helpers.ts';
import type { Conversation, Message } from '../../../src/shared/model/chat.ts';
import { MARKS_LEGEND, type TextMarks } from '../../../src/shared/voice/marks.ts';

const BODY = 'Send the offer to Teydra by fifteen hundred';

function badRequest(fn: () => unknown): void {
  assert.throws(fn, (error: unknown) => error instanceof WorkforceError && error.code === 'bad_request' && (error.details as { param?: string })?.param === 'speech');
}

test('speechMeta: a known source and `live`; nothing else is kept', () => {
  assert.equal(speechMeta(undefined), undefined);
  assert.equal(speechMeta(null), undefined);
  assert.deepEqual(speechMeta({ source: 'endpoint', unsure: [{ text: 'x' }], confidence: 0.5, heard: 'y' }), { source: 'endpoint' });
  assert.deepEqual(speechMeta({ source: 'endpoint', live: true }), { source: 'endpoint', live: true });
  assert.deepEqual(speechMeta({ source: 'endpoint', live: true, cut: true }), { source: 'endpoint', live: true, cut: true });
  assert.deepEqual(speechMeta({ source: 'endpoint', live: 'yes' }), { source: 'endpoint' }, 'live only when true');
  badRequest(() => speechMeta({ source: 'windows' })); // no 0.3.x client sent it (Einfach-Runde 2: the update floor is 0.3.21)
  badRequest(() => speechMeta('spoken'));
  badRequest(() => speechMeta({ source: 'browser' }));
  badRequest(() => speechMeta([]));
  assert.deepEqual(withSpeech({ model: 'x' }, undefined), { model: 'x' });
  assert.deepEqual(withSpeech({}, { source: 'endpoint' }), { via: 'voice', speech: { source: 'endpoint' } });
  // A voice message: its recording is one of the line's own files and the body its words; anything else is ignored, not refused.
  const files = [{ fileId: 'fil_1', name: 'Voice.wav', mime: 'audio/wav', size: 9 }];
  const voice = { source: 'endpoint', recording: 'fil_1' };
  const plain = { via: 'voice', speech: { source: 'endpoint' } };
  assert.deepEqual(withSpeech({}, voice, 'Hello', undefined, files), { ...plain, dictation: { fileId: 'fil_1' } });
  assert.deepEqual(withSpeech({}, voice, 'Hello'), plain, 'not a file of this line');
  assert.deepEqual(withSpeech({}, voice, ' ', undefined, files), plain, 'no words yet: the recording is transcribed on arrival');
  assert.deepEqual(withSpeech({}, { ...voice, recording: 7 }, 'Hello', undefined, files), plain);
});

test('ChatService.send: human speech becomes meta.via voice + meta.speech; agents cannot attach speech', () => {
  const h = harness();
  const tom = h.org.add(agent('ag_tom', 'Tom'));
  const chat = h.chats.create({ agentIds: [tom.id], createdBy: HUMAN_ID });
  const spoken = h.chats.send({ conversationId: chat.id, body: BODY, authorId: HUMAN_ID, speech: { source: 'endpoint' } });
  assert.equal(spoken.meta.via, 'voice');
  assert.deepEqual(spoken.meta.speech, { source: 'endpoint' });
  assert.deepEqual(h.chats.message(spoken.id)?.meta.speech, spoken.meta.speech, 'stored with the message');
  const typed = h.chats.send({ conversationId: chat.id, body: 'Typed', authorId: HUMAN_ID });
  assert.deepEqual(typed.meta, {});
  const fromAgent = h.chats.send({ conversationId: chat.id, body: BODY, authorId: tom.id, speech: { source: 'endpoint' } });
  assert.equal(fromAgent.meta.speech, undefined);
  assert.throws(() => h.chats.send({ conversationId: chat.id, body: 'x', authorId: HUMAN_ID, speech: { source: 'nope' } as never }), WorkforceError);
});

test('context: a line dictated whole reads in the dictation tags, with the legend once (c1, 08.12.2026)', () => {
  const f = fixture();
  const chat = f.chats.create({ agentIds: [f.vid.id], createdBy: HUMAN_ID });
  f.chats.send({ conversationId: chat.id, body: 'Plain typed line', authorId: HUMAN_ID });
  f.chats.send({ conversationId: chat.id, body: BODY, authorId: HUMAN_ID, speech: { source: 'endpoint' } });
  const lines = f.context.delta({ agent: f.vid, conversationId: chat.id, sinceSeq: 0 }).text.split('\n');
  assert.deepEqual(lines.slice(-3).map(asSaid), ['[11:00] Alex: Plain typed line', `[11:00] Alex: ⟦Diktat⟧${BODY}⟦/Diktat⟧`, MARKS_LEGEND]);
});

test('RPC messages.send takes `speech` from the composer or a phone; a wrong shape is a bad_request', async (t) => {
  const f = rpcFixture();
  t.after(f.cleanup);
  f.org.add(agent('ag_ava', 'Ava'));
  const phone = new TestClient(f.server, PHONE);
  const chat = await phone.call<Conversation>('chats.create', { agentIds: ['ag_ava'] });
  const sent = await phone.call<Message>('messages.send', { conversationId: chat.id, body: BODY, speech: { source: 'endpoint', live: true } });
  assert.equal(sent.meta.via, 'voice');
  assert.deepEqual(sent.meta.speech, { source: 'endpoint', live: true });
  const wrong = await phone.request('messages.send', { conversationId: chat.id, body: BODY, speech: { source: 'radio' } });
  assert.equal(wrong.error?.code, 'bad_request');
});

// B-082: the body stays plain; marks travel beside it as meta.marks (checked against the body), an edit drops them and
// only the agent's view shows them (context/render.ts) – with the legend once; an older inline body still reads so.
const SAID = 'Send the offer to Teydra by three';
const MARKS: TextMarks = { dictated: [{ start: 0, end: 33, notes: ['"Teydra" 55 %, maybe "Tedra" 30 %'] }] };

test('withSpeech keeps checked marks beside the plain body; spans outside the body are dropped', () => {
  assert.deepEqual(withSpeech({}, { source: 'endpoint' }, SAID, MARKS), { via: 'voice', speech: { source: 'endpoint' }, marks: MARKS });
  assert.deepEqual(withSpeech({}, undefined, SAID, { dictated: [{ start: 30, end: 90 }] }), {}, 'nothing valid: no marks');
  assert.deepEqual(withSpeech({}, undefined, SAID, 'junk'), {});
  assert.deepEqual(withSpeech({}, undefined, SAID, { dictated: [{ start: 0, end: 4 }] }), { marks: { dictated: [{ start: 0, end: 4 }] } }, 'typed and dictated, no speech meta');
});

test('ChatService: a person\'s marks are stored as meta.marks, an agent\'s are not; an edit drops them', () => {
  const h = harness();
  const tom = h.org.add(agent('ag_tom', 'Tom'));
  const chat = h.chats.create({ agentIds: [tom.id], createdBy: HUMAN_ID });
  const sent = h.chats.send({ conversationId: chat.id, body: SAID, authorId: HUMAN_ID, speech: { source: 'endpoint' }, marks: MARKS });
  assert.equal(sent.body, SAID, 'the body stays plain');
  assert.deepEqual(h.chats.message(sent.id)?.meta.marks, MARKS);
  assert.equal(h.chats.send({ conversationId: chat.id, body: SAID, authorId: tom.id, marks: MARKS }).meta.marks, undefined);
  assert.deepEqual(h.chats.edit(sent.id, SAID, HUMAN_ID).meta.marks, MARKS, 'the same words keep their marks');
  const edited = h.chats.edit(sent.id, 'Send the offer to Teydra by four', HUMAN_ID);
  assert.equal(edited.meta.marks, undefined);
  assert.equal(h.chats.message(sent.id)?.meta.marks, undefined, 'stored without them');
  assert.deepEqual(h.chats.message(sent.id)?.meta.speech, { source: 'endpoint' }, 'the rest of the meta stays');
});

test('context: the agent reads the notes under the words, with the legend once; an older inline body stays as it is', () => {
  const f = fixture();
  const chat = f.chats.create({ agentIds: [f.vid.id], createdBy: HUMAN_ID });
  f.chats.send({ conversationId: chat.id, body: SAID, authorId: HUMAN_ID, speech: { source: 'endpoint' }, marks: MARKS });
  f.chats.send({ conversationId: chat.id, body: 'Call ⟦?Ben|40%⟧ later', authorId: HUMAN_ID });
  const text = f.context.delta({ agent: f.vid, conversationId: chat.id, sinceSeq: 0 }).text;
  assert.ok(/⟦Diktat⟧Send the offer to Teydra by three⟦\/Diktat⟧\n\s*⟦Heard: "Teydra" 55 %, maybe "Tedra" 30 %⟧/.test(text), text);
  assert.ok(text.includes('Call ⟦?Ben|40%⟧ later'));
  assert.equal(text.split(MARKS_LEGEND).length - 1, 1, 'the legend once');
});

test('an older phone still sends its unsure places as spans: the agent reads the words plain and the doubt as a note', () => {
  const f = fixture();
  const chat = f.chats.create({ agentIds: [f.vid.id], createdBy: HUMAN_ID });
  const said = 'Grüße 👋 an Jürgen';
  const start = said.indexOf('Jürgen');
  f.chats.send({ conversationId: chat.id, body: said, authorId: HUMAN_ID, marks: { uncertain: [{ start, end: start + 6, pct: 50, alts: [{ t: 'Jörg', pct: 20 }] }] } as never });
  const text = f.context.delta({ agent: f.vid, conversationId: chat.id, sinceSeq: 0 }).text;
  assert.ok(/Grüße 👋 an Jürgen⟦\/Diktat⟧\n\s*⟦Heard: "Jürgen" 50 %, maybe "Jörg" 20 %⟧/.test(text), text);
});

test('RPC messages.send takes `marks`; messages.edit drops them', async (t) => {
  const f = rpcFixture();
  t.after(f.cleanup);
  f.org.add(agent('ag_ava', 'Ava'));
  const phone = new TestClient(f.server, PHONE);
  const chat = await phone.call<Conversation>('chats.create', { agentIds: ['ag_ava'] });
  const sent = await phone.call<Message>('messages.send', { conversationId: chat.id, body: SAID, speech: { source: 'endpoint' }, marks: MARKS });
  assert.deepEqual(sent.meta.marks, MARKS);
  const edited = await phone.call<Message>('messages.edit', { id: sent.id, body: 'Something else' });
  assert.equal(edited.meta.marks, undefined);
});
