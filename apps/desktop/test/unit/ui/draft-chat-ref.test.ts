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
