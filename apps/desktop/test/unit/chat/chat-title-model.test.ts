// task_k9mr7ep1 p2: the small model names a chat only when the rules find nothing usable – once per chat, after the
// commit, never over a person's name, and a failing model leaves the chat untitled without an error (chat/title-fallback.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from './harness.ts';
import { cleanModelTitle, titleFromModel } from '../../../src/runtime/chat/title-fallback.ts';
import type { StructuredRunner } from '../../../src/runtime/decision/types.ts';

type Reply = Awaited<ReturnType<StructuredRunner>>;

function setup(answer: (call: number) => Promise<Reply>) {
  const h = harness();
  h.org.add(agent('ag_tom', 'Tom'));
  h.org.add(agent('ag_lea', 'Lea'));
  const calls: string[] = [];
  const runner: StructuredRunner = async (input) => { calls.push(input.prompt); return answer(calls.length); };
  (h.services as unknown as { splitHelper: StructuredRunner }).splitHelper = runner;
  const chat = h.chats.create({ agentIds: ['ag_tom', 'ag_lea'], createdBy: 'human' });
  return { h, calls, chat };
}

const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve)); };
const said = (title: string): Reply => ({ text: '', structured: { title }, by: 'small-model' });

test('(a) nothing usable: the model names the chat, asked exactly once – a second empty line asks nothing', async () => {
  const { h, calls, chat } = setup(async () => said('„Kurze Rückfrage zum Projekt“.'));
  h.chats.send({ conversationId: chat.id, body: 'Bitte! 👍 …', authorId: 'human' });
  assert.equal(h.chats.get(chat.id)!.title, '', 'the send itself never waits for the model');
  await settle();
  assert.equal(h.chats.get(chat.id)!.title, 'Kurze Rückfrage zum Projekt', 'quotes and the ending dot are cleaned');
  assert.equal(h.chats.get(chat.id)!.titleNamed, false, 'a runtime title, the person may still name it');
  h.chats.send({ conversationId: chat.id, body: 'ok?', authorId: 'human' });
  await settle();
  assert.equal(calls.length, 1);
});

test('(a) once per chat even when the model gave nothing: the kv marker blocks a second ask', async () => {
  const { h, calls, chat } = setup(async () => said(''));
  h.chats.send({ conversationId: chat.id, body: '???', authorId: 'human' });
  await settle();
  assert.equal(h.chats.get(chat.id)!.title, '', 'an empty answer is no title');
  await titleFromModel(h.services as never, chat.id, '???', { get: (id) => h.chats.get(id), write: () => assert.fail('no second title') });
  assert.equal(calls.length, 1);
});

test('(b) usable text: the rules name the chat and the model is never asked', async () => {
  const { h, calls, chat } = setup(async () => said('Falsch'));
  h.chats.send({ conversationId: chat.id, body: 'Angebot für Firma Weber schreiben', authorId: 'human' });
  await settle();
  assert.equal(h.chats.get(chat.id)!.title, 'Angebot für Firma Weber schreiben');
  assert.equal(calls.length, 0);
});

test('(c) renamed while the model ran: the person\'s name stays', async () => {
  let release!: (reply: Reply) => void;
  const { h, calls, chat } = setup(() => new Promise<Reply>((resolve) => { release = resolve; }));
  h.chats.send({ conversationId: chat.id, body: '🙂', authorId: 'human' });
  await settle();
  assert.equal(calls.length, 1);
  h.chats.update(chat.id, { title: 'Mein Name' }, 'human');
  release(said('Freundlicher Gruß'));
  await settle();
  assert.equal(h.chats.get(chat.id)!.title, 'Mein Name');
  assert.equal(h.chats.get(chat.id)!.titleNamed, true);
});

test('(c) a chat named before its first line: the model is never asked', async () => {
  const { h, calls, chat } = setup(async () => said('Falsch'));
  h.chats.update(chat.id, { title: 'Vorher benannt' }, 'ag_tom');
  h.chats.send({ conversationId: chat.id, body: '…', authorId: 'human' });
  await settle();
  assert.equal(h.chats.get(chat.id)!.title, 'Vorher benannt');
  assert.equal(calls.length, 0);
});

test('(d) the model throws or times out: no error, no title', async () => {
  for (const failure of [new Error('engine down'), Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })]) {
    const { h, calls, chat } = setup(async () => { throw failure; });
    assert.doesNotThrow(() => h.chats.send({ conversationId: chat.id, body: '!!!', authorId: 'human' }));
    await settle();
    assert.equal(calls.length, 1);
    assert.equal(h.chats.get(chat.id)!.title, '');
  }
});

test('no helper model (tests, nothing connected): nothing is asked, the chat stays untitled', async () => {
  const h = harness();
  h.org.add(agent('ag_tom', 'Tom'));
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  h.chats.send({ conversationId: chat.id, body: '👍', authorId: 'human' });
  await settle();
  assert.equal(h.chats.get(chat.id)!.title, '');
});

test('cleanModelTitle: one line, no URL or quotes, cut at a word boundary within 48 characters', () => {
  assert.equal(cleanModelTitle('Titel: "Reise nach Wien planen"\nweil …'), 'Reise nach Wien planen');
  assert.equal(cleanModelTitle('Seite https://example.com/x prüfen'), 'Seite prüfen');
  assert.equal(cleanModelTitle('…!?'), '');
  assert.equal(cleanModelTitle(42), '');
  const long = cleanModelTitle('Sehr lange Überschrift mit vielen Wörtern die nicht passen dürfen');
  assert.ok(long.length <= 48 && 'Sehr lange Überschrift mit vielen Wörtern die nicht passen dürfen'.startsWith(long) && !long.endsWith(' '));
  assert.equal(long, 'Sehr lange Überschrift mit vielen Wörtern die');
});
