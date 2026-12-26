// A number can be reused while any of these promises is open. Only an author and a chat reference persist.
// Owns: the outbox's binding, final acknowledgement, address changes and refusal handoff. Never: real RPC or storage.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ConversationSummary, Message } from '../../../src/shared/model/chat.ts';
import type { OutboxLine } from '../../../src/ui/chat/pending-sends.ts';

Object.assign(globalThis, { indexedDB: {} });
const { rpc, RpcError } = await import('../../../src/ui/lib/rpc.ts');
const { pageStorage } = await import('../../../src/ui/lib/outbox.ts');
const disk = new Map<string, unknown>();
Object.assign(pageStorage!, {
  async get(key: string) { return structuredClone(disk.get(key)); },
  async set(key: string, value: unknown) { disk.set(key, structuredClone(value)); },
  async remove(key: string) { disk.delete(key); },
  async values(prefix: string) { return [...disk].filter(([key]) => key.startsWith(prefix)).map(([, row]) => structuredClone(row)); },
});

type Params = Record<string, unknown>;
const sent: Params[] = [];
const uploads: Params[] = [];
const openers: Array<() => void> = [];
const final = (p: Params) => ({
  id: p.clientId, conversationId: p.conversationId, seq: sent.length, authorId: 'human', authorKind: 'human', kind: 'text',
  body: p.body, attachments: p.attachments ?? [], mentions: [], priority: 'normal', state: 'final', silent: false, meta: { chatRef: p.chatRef }, createdAt: 1000,
}) as unknown as Message;
let answer: (p: Params) => Promise<unknown> = async (p) => final(p);
let uploading: (() => Promise<void>) | undefined;
Object.assign(rpc, {
  async call(method: string, p: Params) {
    if (method === 'files.uploadChunk') {
      uploads.push(p);
      const file = { id: String(uploads.length).padStart(64, 'f'), name: p.name, mime: 'audio/wav', size: 3, createdAt: 1 };
      await uploading?.();
      return { received: 3, file };
    }
    if (method !== 'messages.send') return { ok: true };
    sent.push(p);
    return answer(p);
  },
  onOpen(fn: () => void) { openers.push(fn); return () => undefined; },
  on: () => () => undefined,
});

const { conversations, messagesFor, putMessage } = await import('../../../src/ui/lib/store.ts');
const { draftFor, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const { sendDraft } = await import('../../../src/ui/chat/composer/send.ts');
const { addPending, queueLine, sendingText, startChatOutbox } = await import('../../../src/ui/chat/pending-sends.ts');
const { loadSession, session, sessionDisconnected } = await import('../../../src/ui/lib/session.ts');
const { recordKeyFor } = await import('../../../src/ui/pwa/take-rows.ts');
const { heldAttachment, takeStore } = await import('../../../src/ui/lib/take-store.ts');
const person = (supports = true) => ({ kind: 'person', secure: true, allowedMethods: ['files.uploadChunk', 'messages.send'], person: { id: 'per_a' }, ...(supports ? { chatRefs: true } : {}) }) as unknown as NonNullable<typeof session.value>;
const connect = async (supports = true) => { startChatOutbox(); rpc.status.value = 'open'; await loadSession(async () => person(supports)); await turn(); };
const turn = () => new Promise<void>((done) => setImmediate(done));
const view = (...pairs: [string, string][]) => { conversations.value = pairs.map(([id, chatRef]) => ({ id, chatRef, members: [] }) as unknown as ConversationSummary); };
const text = (id: string) => draftFor(id).peek().text;
const shown = (id: string) => messagesFor(id).peek().map((m) => [m.id, m.body, m.state]);
const calls = (id: string) => sent.filter((p) => p.clientId === id);
const record = (ref: string) => recordKeyFor('person:per_a', ref);
const row = (ref: string, id: string) => 'chat-v2:' + record(ref) + ':' + id;
const make = (conversationId: string, chatRef: string, id: string): OutboxLine => ({
  id, conversationId, chatRef, recordKey: record(chatRef), at: 1, body: id, text: id, level: 'normal', as: 'normal', attachments: [], mentions: [],
});

test('cold, offline, then an old link: show a saved line only at its one address, and wait for chat refs', async () => {
  const ref = 'first:chat/one', id = 'msg_first';
  disk.set(row(ref, id), make('1', ref, id));
  rpc.status.value = 'closed';
  session.value = person();
  view(['1', 'different']);
  startChatOutbox();
  await turn();
  assert.deepEqual(shown('1'), []);
  view(['1', 'different'], ['2', ref], ['3', ref]);
  await turn();
  assert.deepEqual([shown('2'), shown('3')], [[], []]);
  view(['1', 'different'], ['2', ref]);
  await turn();
  assert.deepEqual(shown('2'), [[id, id, 'sending']]);
  await connect(false);
  assert.deepEqual(calls(id), []);
  assert.ok(disk.has(row(ref, id)));
  view(['2', 'other'], ['4', ref]);
  assert.deepEqual(shown('2'), []);
  assert.deepEqual(shown('4'), [[id, id, 'sending']]);
  await connect();
  assert.deepEqual(calls(id).map((p) => [p.conversationId, p.chatRef]), [['4', ref]]);
  assert.deepEqual(shown('4'), [[id, id, 'final']]);
  assert.equal(disk.has(row(ref, id)), false);
});

test('a chat list echo and unproven answers do not release or spin; retry the same client id on a fresh link', async (t) => {
  const chat = '5', ref = 'proof', id = 'msg_proof';
  t.after(() => { answer = async (p) => final(p); });
  view([chat, ref]);
  await connect();
  const invalid = [{ meta: {} }, { meta: { chatRef: 'different' } }, { authorId: 'per_b' }, { authorId: 'per_a' }, { authorKind: 'agent' }, { state: 'sending' }, { id: 'other' }, { conversationId: '6' }];
  answer = async (p) => ({ ...final(p), ...invalid[calls(id).length - 1] });
  assert.equal(await queueLine(make(chat, ref, id)), false);
  putMessage(final(calls(id)[0]!), true);
  for (let i = 1; i <= invalid.length; i++) {
    for (const fn of openers) fn();
    await turn();
    assert.equal(calls(id).length, i);
    assert.ok(disk.has(row(ref, id)));
    sessionDisconnected();
    await connect();
  }
  assert.equal(calls(id).length, invalid.length + 1);
  assert.equal(disk.has(row(ref, id)), false);
});

test('a confirmed line moves no text or files into the replacement and cannot remove its preview', async (t) => {
  const ref = 'sent', id = 'msg_late';
  const started = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
  t.after(() => { answer = async (p) => final(p); finish.resolve(); });
  view(['here', ref]);
  await connect();
  answer = async (p) => { started.resolve(); await finish.promise; return final(p); };
  const result = queueLine(make('here', ref, id));
  await started.promise;
  view(['here', 'next'], ['there', ref]);
  updateDraft('here', { text: 'replacement' });
  addPending({ id, conversationId: 'here', body: 'other', attachments: [] });
  finish.resolve();
  assert.equal(await result, true);
  await turn();
  assert.equal(text('here'), 'replacement');
  assert.deepEqual(shown('here'), [[id, 'other', 'sending']]);
  assert.deepEqual(shown('there'), []);
  assert.equal(disk.has(row(ref, id)), false);
  assert.equal(calls(id).length, 1);
});

test('while uploading, a change of address stops the next file; retry both for the original chat', async (t) => {
  const ref = 'audio', id = 'msg_audio';
  const started = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
  t.after(() => { uploading = undefined; finish.resolve(); });
  view(['7', ref]);
  await connect();
  const line = make('7', ref, id);
  for (const name of ['One.wav', 'Two.wav']) {
    const take = await takeStore.hold(new Blob(['wav'], { type: 'audio/wav' }), name, '7', 'person:per_a', ref);
    line.attachments.push(heldAttachment(take));
  }
  uploading = async () => { started.resolve(); await finish.promise; };
  const result = queueLine(line);
  await started.promise;
  view(['7', 'not-it']);
  uploading = undefined;
  finish.resolve();
  assert.equal(await result, false);
  assert.deepEqual(calls(id), []);
  assert.deepEqual(shown('7'), []);
  assert.ok(disk.has(row(ref, id)));
  assert.equal(uploads.length, 1);
  view(['7', 'not-it'], ['8', ref]);
  for (let i = 0; i < 100 && disk.has(row(ref, id)); i++) await turn();
  assert.deepEqual(uploads.map((p) => [p.conversationId, p.chatRef, p.name]), [
    ['7', ref, 'One.wav'], ['8', ref, 'One.wav'], ['8', ref, 'Two.wav'],
  ]);
  assert.deepEqual(calls(id).map((p) => [p.conversationId, p.chatRef]), [['8', ref]]);
  assert.equal(disk.has(row(ref, id)), false);
});

test('a late refusal waits through a missing address, then returns once to the right field, even offline', async (t) => {
  const ref = 'back', id = 'msg_refused';
  const started = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
  t.after(() => { answer = async (p) => final(p); finish.resolve(); });
  view(['9', ref]);
  await connect();
  answer = async () => { started.resolve(); await finish.promise; throw new RpcError({ code: 'bad_request', message: 'Not accepted.' }); };
  const result = queueLine(make('9', ref, id));
  await started.promise;
  view(['9', 'replacement']);
  updateDraft('9', { text: 'someone else' });
  finish.resolve();
  assert.equal(await result, false);
  assert.match((disk.get(row(ref, id)) as OutboxLine).refused!, /Not accepted/);
  assert.equal(text('9'), 'someone else');
  rpc.status.value = 'closed';
  sessionDisconnected();
  view(['9', 'replacement'], ['10', ref]);
  await turn();
  assert.equal(text('10'), id);
  assert.equal(text('9'), 'someone else');
  assert.equal(disk.has(row(ref, id)), false);
  await connect();
  assert.equal(text('10'), id);
  assert.equal(calls(id).length, 1);
  rpc.status.value = 'closed';
});

test('a late Send cannot borrow a new field; a fresh offline Send at the same number keeps its own binding', async () => {
  const id = 'msg_field', chat = '11', ref = 'now';
  await connect();
  rpc.status.value = 'closed';
  sessionDisconnected();
  view([chat, 'previous']);
  const tap = { conversationId: chat, chatRef: 'previous', recordKey: record('previous'), id, level: 'normal' as const, body: 'old', mentions: () => [] };
  view([chat, ref]);
  updateDraft(chat, { text: 'fresh' });
  assert.equal(await sendDraft(tap), false);
  assert.equal(text(chat), 'fresh');
  assert.deepEqual(shown(chat), []);
  assert.equal(await sendDraft({ ...tap, body: 'fresh', chatRef: ref, recordKey: record(ref) }), false);
  assert.equal(text(chat), '');
  assert.deepEqual(shown(chat), [[id, 'fresh', 'sending']]);
  assert.ok(disk.has(row(ref, id)));
  assert.deepEqual(calls(id), []);
  view([chat, 'previous'], ['12', ref]);
  await connect();
  assert.deepEqual(calls(id).map((p) => [p.conversationId, p.chatRef, p.body]), [['12', ref, 'fresh']]);
  rpc.status.value = 'closed';
});

test('dictation previews and removal keep their own chat even with the same client id', async () => {
  const id = 'msg_same';
  await connect();
  view(['13', 'red'], ['14', 'green']);
  addPending({ id, conversationId: '13', body: 'red', attachments: [], preview: () => 'team' });
  addPending({ id, conversationId: '14', body: 'green', attachments: [] });
  assert.equal(sendingText(messagesFor('13').peek()[0]!), 'red team');
  assert.equal(sendingText(messagesFor('14').peek()[0]!), 'green');
  view(['13', 'other'], ['14', 'green']);
  assert.deepEqual(shown('13'), []);
  assert.deepEqual(shown('14'), [[id, 'green', 'sending']]);
  rpc.status.value = 'closed';
});
