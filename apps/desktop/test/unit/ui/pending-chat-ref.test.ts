// A number can be reused while any of these promises is open. Only an author and a chat reference persist.
// Owns: the outbox's binding, final acknowledgement, address changes and refusal handoff. Never: real RPC or storage.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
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

const { conversations, forgetChat, messagesFor, putMessage } = await import('../../../src/ui/lib/store.ts');
const { draftFor, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const { sendDraft } = await import('../../../src/ui/chat/composer/send.ts');
const { addPending, queueLine, sendingText, startChatOutbox } = await import('../../../src/ui/chat/pending-sends.ts');
const { loadSession, session, sessionDisconnected } = await import('../../../src/ui/lib/session.ts');
const { recordKeyFor } = await import('../../../src/ui/pwa/take-rows.ts');
const { heldAttachment, heldKey, takeStore } = await import('../../../src/ui/lib/take-store.ts');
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

test('a member reconnects before summaries: not_found at the unreadable old number keeps the original line and its place', async (t) => {
  const ref = 'moved', first = 'msg_first_move', next = 'msg_second_move', other = 'msg_other_chat';
  t.after(() => { answer = async (p) => final(p); });
  rpc.status.value = 'closed';
  sessionDisconnected();
  session.value = person();
  view(['old', ref], ['other', 'healthy']);
  startChatOutbox();
  const original = make('old', ref, first);
  await queueLine(original);
  await queueLine({ ...make('old', ref, next), at: 2 });
  await queueLine({ ...make('other', 'healthy', other), at: 3 });
  answer = async (p) => {
    if (p.conversationId === 'old') throw new RpcError({ code: 'not_found', message: 'Not found.' });
    return final(p);
  };
  const start = sent.length;
  await connect();
  assert.deepEqual(sent.slice(start).map((p) => p.clientId), [first, other], 'only the old number is blocked');
  assert.deepEqual(disk.get(row(ref, first)), original);
  assert.equal(text('old'), '');
  assert.equal(draftFor('old').peek().notSent, undefined);
  for (const fn of openers) fn();
  await connect(); // refreshed session.info on the same link, still no new address
  assert.equal(calls(first).length, 1);
  assert.equal(calls(next).length, 0);
  sessionDisconnected();
  await connect();
  assert.deepEqual(sent.slice(start + 2).map((p) => p.clientId), [first], 'one try at the same address on a fresh link');
  view(['old', 'taker'], ['new', ref], ['other', 'healthy']);
  await turn();
  assert.deepEqual(sent.slice(start + 3).map((p) => [p.conversationId, p.chatRef, p.clientId]), [
    ['new', ref, first], ['new', ref, next],
  ]);
  assert.equal(text('old'), '');
  assert.equal(disk.has(row(ref, first)) || disk.has(row(ref, next)), false);
});

test('a bad proof pauses just that chat; unavailability in another keeps its timer even after a successful send', async (t) => {
  const { mock } = await import('node:test');
  const first = 'msg_unproven', second = 'msg_behind', retry = 'msg_retry', last = 'msg_ok';
  t.after(() => { answer = async (p) => final(p); mock.timers.reset(); });
  rpc.status.value = 'closed';
  sessionDisconnected();
  session.value = person();
  view(['a', 'no-proof'], ['b', 'retry'], ['c', 'ok']);
  startChatOutbox();
  await queueLine(make('a', 'no-proof', first));
  await queueLine({ ...make('a', 'no-proof', second), at: 2 });
  await queueLine({ ...make('b', 'retry', retry), at: 3 });
  await queueLine({ ...make('c', 'ok', last), at: 4 });
  const start = sent.length;
  let down = true;
  answer = async (p) => {
    if (p.clientId === first) return { ...final(p), authorKind: 'agent' };
    if (p.clientId === retry && down) throw new RpcError({ code: 'unavailable', message: 'Waiting for the sent line to match this chat.' });
    return final(p);
  };
  mock.timers.enable({ apis: ['setTimeout'] });
  await connect();
  assert.deepEqual(sent.slice(start).map((p) => p.clientId), [first, retry, last]);
  assert.ok(disk.has(row('no-proof', first)) && disk.has(row('no-proof', second)));
  down = false;
  mock.timers.tick(5000);
  await turn();
  assert.deepEqual(sent.slice(start).map((p) => p.clientId), [first, retry, last, retry]);
  assert.equal(disk.has(row('retry', retry)), false);
  answer = async (p) => final(p);
  sessionDisconnected();
  await connect();
  assert.deepEqual(sent.slice(start + 4).map((p) => p.clientId), [first, second]);
});

test('refreshing session.info on the same confirmed link during upload does not restart the upload', async (t) => {
  const ref = 'refresh', id = 'msg_refresh', line = make('after', ref, id);
  view(['after', ref]);
  await connect();
  const piece = await takeStore.hold(new Blob(['wav'], { type: 'audio/wav' }), 'Refresh.wav', 'after', 'person:per_a', ref);
  line.attachments.push(heldAttachment(piece));
  const before = uploads.length;
  t.after(() => { uploading = undefined; });
  uploading = async () => { uploading = undefined; await loadSession(async () => person()); };
  assert.equal(await queueLine(line), true);
  assert.equal(uploads.length - before, 1);
  assert.equal(calls(id).length, 1);
});

/** Two chats send a line with a recording each, side by side. While both are on their way the numbers move on: the second's old one is the first's new one. */
async function movedWhileUploading(t: TestContext, name: string, refusal?: () => never) {
  const refs = [name + '-one', name + '-two'] as const;
  const ids = ['msg_' + name + '_1', 'msg_' + name + '_2'] as const;
  const go = Promise.withResolvers<void>();
  t.after(() => { uploading = undefined; go.resolve(); rpc.status.value = 'closed'; });
  // The fake summary list does not clear final messages when the next test reuses a number.
  for (const id of ['21', '22', '23']) forgetChat(id);
  view(['21', refs[0]], ['22', refs[1]]);
  await connect();
  const lines: OutboxLine[] = [];
  for (const [i, chat] of ['21', '22'].entries()) {
    const take = await takeStore.hold(new Blob(['wav ' + i], { type: 'audio/wav' }), refs[i] + '.wav', chat, 'person:per_a', refs[i]!);
    lines.push({ ...make(chat, refs[i]!, ids[i]!), attachments: [heldAttachment(take)] });
  }
  let open = 0;
  uploading = async () => { open++; await go.promise; refusal?.(); };
  const results = lines.map((line) => queueLine(line));
  for (let i = 0; i < 100 && open < 2; i++) await turn();
  assert.equal(open, 2, 'both chats send side by side');
  view(['21', 'taker'], ['22', refs[0]], ['23', refs[1]]);
  uploading = refusal && (async () => { refusal(); });
  go.resolve();
  await Promise.all(results);
  for (let i = 0; i < 100 && ids.some((id, at) => disk.has(row(refs[at]!, id))); i++) await turn();
  assert.equal(ids.some((id, at) => disk.has(row(refs[at]!, id))), false, 'no line is left over');
  for (const ref of refs) assert.deepEqual([...new Set(uploads.filter((p) => p.chatRef === ref).map((p) => p.name))], [ref + '.wav'], 'each chat got its own recording only');
  return { refs, ids };
}

test('two chats whose numbers move on during their uploads: each line goes once, to its own chat', async (t) => {
  const { refs, ids } = await movedWhileUploading(t, 'swap');
  assert.deepEqual(calls(ids[0]).map((p) => [p.conversationId, p.chatRef]), [['22', refs[0]]]);
  assert.deepEqual(calls(ids[1]).map((p) => [p.conversationId, p.chatRef]), [['23', refs[1]]]);
  assert.deepEqual(['21', '22', '23'].map(shown), [[], [[ids[0], ids[0], 'final']], [[ids[1], ids[1], 'final']]]);
});

test('two chats whose numbers move on while their recordings are refused: words and recording come back once, each to its own field', async (t) => {
  const { refs, ids } = await movedWhileUploading(t, 'swapback', () => { throw new RpcError({ code: 'bad_request', message: 'No such kind of file.' }); });
  assert.deepEqual([...calls(ids[0]), ...calls(ids[1])], []);
  assert.deepEqual(['21', '22', '23'].map(text), ['', ids[0], ids[1]]);
  assert.deepEqual(['21', '22', '23'].map(shown), [[], [], []]);
  for (const [i, chat] of ['22', '23'].entries()) {
    const chips = draftFor(chat).peek().attachments;
    assert.deepEqual(chips.map((file) => file.name), [refs[i] + '.wav']);
    const piece = await takeStore.take(heldKey(chips[0]!.fileId)!, 'person:per_a', refs[i]);
    assert.equal(await piece?.blob.text(), 'wav ' + i);
  }
});
