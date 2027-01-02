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
