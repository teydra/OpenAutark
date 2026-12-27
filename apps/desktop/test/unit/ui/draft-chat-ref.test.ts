// A chat number may be reused while a draft waits on disk, a summary or a reply.
// Owns: the draft lifecycle around a change of identity. Never: real storage, calls or a device.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';

Object.assign(globalThis, { indexedDB: {} });
const { pageStorage } = await import('../../../src/ui/lib/outbox.ts');
const { rpc, RpcError } = await import('../../../src/ui/lib/rpc.ts');
const { loadSession, sessionDisconnected } = await import('../../../src/ui/lib/session.ts');
const disk = new Map<string, unknown>();
Object.assign(pageStorage!, {
  async set(key: string, value: unknown) { disk.set(key, structuredClone(value)); },
  async get(key: string) { return structuredClone(disk.get(key)); },
  async remove(key: string) { disk.delete(key); },
  async values(prefix: string) { return [...disk].filter(([key]) => key.startsWith(prefix)).map(([, row]) => structuredClone(row)); },
});
const saves: Array<{ conversationId: string; chatRef: string; text: string }> = [];
let answer = async () => ({ ok: true });
Object.assign(rpc, { call(method: string, params: typeof saves[number]) {
  if (method === 'ui.saveDraft') saves.push(params);
  return answer();
} });
const { conversations } = await import('../../../src/ui/lib/store.ts');
const drafts = await import('../../../src/ui/chat/composer/draft.ts');
const { sentRevisions } = await import('../../../src/ui/chat/composer/draft-store.ts');
const { recordKeyFor } = await import('../../../src/ui/pwa/take-rows.ts');
const tick = () => new Promise<void>((done) => setImmediate(done));
const chats = (...pairs: [string, string][]) => {
  conversations.value = pairs.map(([id, chatRef]) => ({ id, chatRef }) as ConversationSummary);
};
const owner = (supports = true) => loadSession(async () => ({ kind: 'owner', secure: true, allowedMethods: [], ...(supports ? { chatRefs: true as const } : {}) }));
const rowKey = (ref: string) => 'draft-row-v2:owner:' + encodeURIComponent(ref);

test('cold drafts wait for one match, survive a number reuse and never downgrade onto an old link', async () => {
  rpc.status.value = 'closed';
  await owner(false);
  const ref = 'first:chat/one', legacy = 'owner-draft:1';
  disk.set(legacy, { conversationId: '1', text: 'unmarked', at: 1, attachments: [] });
  disk.set(rowKey(ref), { conversationId: '1', chatRef: ref, text: 'still here', at: 2, rev: 'page/1', attachments: [] });
  chats();
  drafts.startDraftSaves();
  await drafts.draftsReady();
  chats(['1', 'replacement'], ['2', ref], ['3', ref]);
  assert.equal(drafts.draftTarget('2'), undefined);
  assert.equal(drafts.draftFor('1').peek().text, '');
  assert.equal(drafts.draftFor('2').peek().text, '');
  rpc.status.value = 'open';
  chats(['1', 'replacement'], ['3', ref]);
  await drafts.draftsReady();
  assert.equal(drafts.draftFor('3').peek().text, 'still here');
  assert.equal(saves.length, 0);
  assert.ok(disk.has(rowKey(ref)));
  await owner();
  await tick();
  assert.deepEqual(saves.filter((s) => s.chatRef === ref).map((s) => s.conversationId), ['3']);
  assert.ok(!disk.has(rowKey(ref)));
  assert.ok(disk.has(legacy));
});

test('a late answer is not proof at a new address, and a delayed Send release cannot clear a later edit', async () => {
  rpc.status.value = 'open';
  await owner();
  const ref = 'during-call';
  chats(['4', ref]);
  const original = drafts.draftFor('4');
  drafts.updateDraft('4', { text: 'first' });
  let release!: () => void;
  answer = () => new Promise((done) => { release = () => done({ ok: true }); });
  const result = drafts.saveDraftNow('4');
  chats(['4', 'different'], ['5', ref]);
  answer = async () => ({ ok: true });
  release();
  assert.equal(await result, false);
  await tick();
  assert.equal(original, drafts.draftFor('5'));
  assert.equal(drafts.draftText('4'), '');
  assert.deepEqual(saves.filter((s) => s.chatRef === ref).map((s) => s.conversationId), ['4', '5']);
  const receipt = drafts.emptyForSend('5');
  chats(['5', 'more'], ['6', ref]);
  drafts.updateDraft('6', { text: 'later' });
  assert.equal(await drafts.saveDraftNow('6'), true);
  receipt();
  await tick();
  assert.equal(drafts.draftText('6'), 'later');
  assert.deepEqual(saves.filter((s) => s.chatRef === ref).map((s) => s.text), ['first', 'first', 'later']);
  assert.ok(!saves.some((s) => s.chatRef === 'more'));
});

test('only bound snapshot fields reappear; a gap in the list does not lose them and local utilities stay local', async () => {
  await owner();
  chats(['7', 'not-it']);
  drafts.seedDrafts({ drafts: { 7: 'legacy' } });
  assert.equal(drafts.draftFor('7').peek().text, '');
  drafts.seedDrafts({ drafts: { 7: 'waiting' }, draftRefs: { 7: 'snapshot' } });
  assert.equal(drafts.draftText('7'), '');
  const held = drafts.heldDrafts();
  assert.ok(Object.values(held.draftRefs).includes('snapshot'));
  assert.equal(held.draftRefs['7'], undefined);
  drafts.seedDrafts({ drafts: {}, draftRefs: {} });
  chats(['7', 'not-it'], ['8', 'snapshot']);
  assert.equal(drafts.draftText('8'), 'waiting');
  assert.equal(drafts.heldDrafts().draftRefs['8'], 'snapshot');
  drafts.seedDrafts({ drafts: { 8: 'unmarked' } });
  assert.equal(drafts.draftText('8'), 'waiting');
  drafts.updateDraft('local:search', { text: 'query' });
  assert.equal(drafts.draftFor('local:search').peek().text, 'query');
  assert.equal(drafts.heldDrafts().drafts['local:search'], undefined);
  assert.equal(await drafts.saveDraftNow('local:search'), false);
});

test('a sent revision belongs to its own author and reference, never to the reused number', async () => {
  await owner();
  const row = { conversationId: '9', chatRef: 'mine', rev: 'p/2', at: 2, text: 'one', attachments: [] };
  const line = { ...row, body: row.text, draftRevisions: [row.rev], id: 'msg_1' };
  const key = recordKeyFor('owner', row.chatRef);
  disk.set('chat:' + line.id, { ...line, recordKey: key });
  const put = (author: string, chatRef: string) => {
    const recordKey = recordKeyFor(author, chatRef);
    disk.set('chat-v2:' + recordKey + ':' + line.id, { ...line, chatRef, recordKey });
  };
  put('person:second', row.chatRef);
  put('owner', 'other');
  assert.equal((await sentRevisions())(row), false);
  put('owner', row.chatRef);
  assert.equal((await sentRevisions())(row), true);
});

test('a late answer under a different pairing cannot release the first device’s saved row', async () => {
  rpc.status.value = 'open';
  const asDevice = (device: string) => loadSession(async () => ({ kind: 'device', device, secure: true, allowedMethods: ['ui.saveDraft'], chatRefs: true }));
  await asDevice('A');
  await drafts.draftsReady();
  chats(['10', 'paired']);
  drafts.updateDraft('10', { text: 'A only' });
  let release!: () => void;
  answer = () => new Promise((done) => { release = () => done({ ok: true }); });
  const result = drafts.saveDraftNow('10');
  await asDevice('B');
  await drafts.draftsReady();
  answer = async () => ({ ok: true });
  release();
  assert.equal(await result, false);
  await tick();
  assert.equal(drafts.draftText('10'), '');
  assert.ok(disk.has('draft-row-v2:device%3AA:paired'));
  assert.ok(!disk.has('draft-row-v2:device%3AB:paired'));
});

test('a late acknowledgement after disconnect does not confirm Attach or release the local save', async () => {
  rpc.status.value = 'open';
  await owner();
  await drafts.draftsReady();
  chats(['11', 'after-disconnect']);
  drafts.updateDraft('11', { text: 'still on this page' });
  let release!: () => void;
  answer = () => new Promise((done) => { release = () => done({ ok: true }); });
  const result = drafts.saveDraftNow('11');
  sessionDisconnected();
  release();
  assert.equal(await result, false);
  await tick();
  assert.ok(disk.has(rowKey('after-disconnect')));
});

test('a same-link refresh during a save keeps the acknowledgement valid', async () => {
  chats(['12', 'same-link']);
  rpc.status.value = 'open';
  await owner();
  drafts.updateDraft('12', { text: 'still here' });
  const held = Promise.withResolvers<{ ok: boolean }>();
  answer = () => held.promise;
  const result = drafts.saveDraftNow('12');
  await owner();
  answer = async () => ({ ok: true });
  held.resolve({ ok: true });
  assert.equal(await result, true);
  await tick();
  assert.equal(saves.filter((s) => s.chatRef === 'same-link').length, 1);
  assert.ok(!disk.has(rowKey('same-link')));
});

for (const wake of ['reconnect', 'summary gap']) {
  test('a refused address can be right again at the same number after a ' + wake, async () => {
    const ref = 'retry:' + wake;
    chats(['13', ref]);
    rpc.status.value = 'open';
    await owner();
    drafts.updateDraft('13', { text: 'kept' });
    answer = async () => { throw new RpcError({ code: 'unavailable', message: 'Waiting for the chat list to refresh.' }); };
    assert.equal(await drafts.saveDraftNow('13'), false);
    await tick();
    assert.ok(disk.has(rowKey(ref)));
    answer = async () => ({ ok: true });
    if (wake === 'reconnect') {
      sessionDisconnected();
      await owner();
    } else {
      chats(['13', 'replacement']);
      await tick();
      chats(['13', ref]);
    }
    await tick();
    assert.deepEqual(saves.filter((s) => s.chatRef === ref).map((s) => s.conversationId), ['13', '13']);
    assert.ok(!disk.has(rowKey(ref)));
  });
}

test('only a complete bound answer clears a deleted draft and marks the fields ready', async () => {
  await owner();
  chats(['14', 'changed'], ['15', 'removed'], ['16', 'legacy']);
  drafts.seedDrafts({ draftScope: 'owner', drafts: { 15: 'old' }, draftRefs: { 15: 'removed' } });
  drafts.seedDrafts({ drafts: { 14: 'new', 16: 'unbound' }, draftRefs: { 14: 'changed' } });
  assert.equal(drafts.draftsSeeded.peek(), false);
  assert.equal(drafts.draftText('15'), 'old', 'a mixed or incomplete snapshot does not prove a deletion');
  assert.equal(drafts.draftText('16'), '');
  drafts.seedDrafts({ drafts: { 14: 'new' }, draftRefs: { 14: 'changed' } });
  assert.equal(drafts.draftText('14'), 'new');
  assert.equal(drafts.draftText('15'), '');
  assert.equal(drafts.draftsSeeded.peek(), true);
});
