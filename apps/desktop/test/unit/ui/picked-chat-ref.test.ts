// A picked chat file keeps its original owner and reference, not its first number.
// Owns: reopen, concurrent attempts, chunk boundaries and late answers. Never: real storage or transport.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import type { ChatTarget } from '../../../src/ui/lib/chat-target.ts';

Object.assign(globalThis, { indexedDB: {} });
const { pageStorage } = await import('../../../src/ui/lib/outbox.ts');
const disk = new Map<string, unknown>();
Object.assign(pageStorage!, {
  async set(key: string, value: unknown) { disk.set(key, structuredClone(value)); },
  async get(key: string) { return structuredClone(disk.get(key)); },
  async remove(key: string) { disk.delete(key); },
  async values() { return []; },
});

const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const { loadSession, sessionDisconnected } = await import('../../../src/ui/lib/session.ts');
const { conversations } = await import('../../../src/ui/lib/store.ts');
const { uploadBlob, uploadFile } = await import('../../../src/ui/lib/files.ts');
const { ownFiles, pinPicked } = await import('../../../src/ui/lib/local-file-store.ts');
const { stageFile, uploadLocalFile, dropLocalFile, saveLocalFile, localFileBlob } = await import('../../../src/ui/lib/local-files.ts');

const first = { conversationId: 'ch_1', chatRef: 'ref/a' };
const moved = { ...first, conversationId: 'ch_2' };
const other = { ...first, chatRef: 'ref/b' };
const list = (...entries: ChatTarget[]) => {
  conversations.value = entries.map(({ conversationId: id, chatRef }) => ({ id, chatRef }) as ConversationSummary);
};
const picked = () => new File(['abc'], 'one.txt', { type: 'text/plain' });
const stored = { id: 'stored_a', name: 'one.txt', mime: 'text/plain', size: 3, createdAt: 1 };
const calls: { method: string; params: Record<string, unknown> }[] = [];
let during: () => void | Promise<void> = () => undefined;
Object.assign(rpc, { call: async (method: string, params: Record<string, unknown>) => {
  calls.push({ method, params });
  await during();
  if (method === 'files.upload') return stored;
  return params.final ? { file: stored, received: 3 } : { received: 2 };
} });
async function connect(who?: string, chatRefs = true) {
  sessionDisconnected();
  rpc.status.value = 'open';
  await loadSession(async () => ({
    secure: true, allowedMethods: [], chatRefs,
    ...(who ? { kind: 'person', person: { id: who } } : { kind: 'owner' }),
  }) as unknown as SessionInfo);
}
async function start(who?: string) {
  calls.length = 0;
  during = () => undefined;
  list(first);
  await connect(who);
}

test('reopen offline, then the old number goes to a different chat; only the original can take or remove the file', async () => {
  await start();
  sessionDisconnected();
  rpc.status.value = 'closed';
  const file = stageFile(picked(), first);
  await saveLocalFile(file.fileId);
  const bytes = disk.get(file.fileId) as { blob: Blob; chatRef: string };
  assert.equal(bytes.chatRef, first.chatRef);
  assert.match(file.fileId, /^picked\/owner\/ref\/ref%2Fa\/up_/);
  // A disk-only id was never in the page's map. Even after another tab lets go, a pinned draft keeps the bytes.
  const reopened = { ...file, fileId: file.fileId.replace(/up_[^/]+$/, 'up_reopened') };
  disk.set(reopened.fileId, bytes);
  list(other, moved);
  assert.equal(ownFiles([reopened]), false);
  assert.equal(ownFiles([reopened], other.chatRef), false);
  assert.equal(ownFiles([reopened], moved.chatRef), true);
  await pinPicked(reopened.fileId, moved.chatRef);
  disk.delete(reopened.fileId);
  await saveLocalFile(reopened.fileId);
  assert.equal(await (await localFileBlob(reopened.fileId))?.text(), 'abc');
  await dropLocalFile(reopened.fileId, other.chatRef);
  await dropLocalFile(reopened.fileId);
  assert.ok(disk.has(reopened.fileId));
  await connect();
  await assert.rejects(uploadLocalFile(reopened, other));
  await assert.rejects(uploadLocalFile(reopened, first));
  await assert.rejects(uploadLocalFile(reopened));
  assert.equal(calls.length, 0);
  const both = await Promise.all([uploadLocalFile(reopened, moved), uploadLocalFile(reopened, moved)]);
  assert.deepEqual(both.map((item) => item.fileId), [stored.id, stored.id]);
  assert.deepEqual(calls.map(({ method, params }) => [method, params.conversationId, params.chatRef, params.dataBase64]),
    [['files.uploadChunk', moved.conversationId, moved.chatRef, 'YWJj']]);
  await dropLocalFile(reopened.fileId, moved.chatRef);
  assert.equal(await localFileBlob(reopened.fileId), undefined);
  await dropLocalFile(file.fileId, moved.chatRef);
});

test('old links, ambiguous summaries, incomplete targets and number-only rows never degrade into ordinary task uploads', async () => {
  await start();
  const file = stageFile(picked(), first);
  await saveLocalFile(file.fileId);
  await connect(undefined, false);
  await assert.rejects(uploadLocalFile(file, first));
  await connect();
  list(first, moved);
  await assert.rejects(uploadLocalFile(file, first));
  list(first);
  assert.throws(() => stageFile(picked(), { conversationId: first.conversationId }));
  await assert.rejects(uploadFile(picked(), undefined, { conversationId: first.conversationId }));
  const old = { ...file, fileId: 'picked/owner/up_old' };
  disk.set(old.fileId, { scope: 'owner', conversationId: first.conversationId, blob: picked(), name: file.name });
  await assert.rejects(uploadLocalFile(old, first));
  await assert.rejects(uploadLocalFile(old));
  await dropLocalFile(old.fileId);
  assert.ok(disk.has(old.fileId));
  const mismatch = { ...file, fileId: file.fileId.replace(/up_[^/]+$/, 'up_mismatch') };
  disk.set(mismatch.fileId, { scope: 'owner', ...other, blob: picked(), name: file.name });
  await assert.rejects(uploadLocalFile(mismatch, first));
  await dropLocalFile(mismatch.fileId, first.chatRef);
  assert.ok(disk.has(mismatch.fileId));
  assert.equal(calls.length, 0);
  await dropLocalFile(file.fileId, first.chatRef);
});

test('a chat moving between chunks stops this attempt; a member’s fresh upload carries both fields on every chunk', async () => {
  await start('per_a');
  during = () => list(other, moved);
  await assert.rejects(uploadBlob(picked(), stored.name, undefined, rpc, 2, first));
  assert.equal(calls.length, 1);
  during = () => undefined;
  await uploadBlob(picked(), stored.name, undefined, rpc, 2, moved);
  assert.deepEqual(calls.map(({ params }) => [params.index, params.conversationId, params.chatRef]), [
    [0, first.conversationId, first.chatRef], [0, moved.conversationId, moved.chatRef], [1, moved.conversationId, moved.chatRef],
  ]);
});

test('a late final answer cannot follow the old number or the next author; a fresh attempt reads the same bytes', async () => {
  await start('per_a');
  const file = stageFile(picked(), first);
  await saveLocalFile(file.fileId);
  during = () => list(other, moved);
  await assert.rejects(uploadLocalFile(file, first));
  assert.equal(calls.length, 1);
  during = () => connect('per_b');
  await assert.rejects(uploadLocalFile(file, moved));
  await dropLocalFile(file.fileId, moved.chatRef);
  assert.ok(disk.has(file.fileId));
  assert.equal(await localFileBlob(file.fileId), undefined);
  await assert.rejects(uploadLocalFile(file, moved));
  assert.equal(calls.length, 2);
  await connect('per_a');
  during = () => undefined;
  assert.equal((await uploadLocalFile(file, moved)).fileId, stored.id);
  assert.equal(calls.length, 3);
  await dropLocalFile(file.fileId, moved.chatRef);
});

test('a discard rechecks the list after storage answers and leaves an ambiguous pick alone', async () => {
  await start();
  const file = stageFile(picked(), first);
  await saveLocalFile(file.fileId);
  const get = pageStorage!.get;
  Object.assign(pageStorage!, { async get(key: string) {
    const row = await get(key);
    if (key === file.fileId) list(first, moved);
    return row;
  } });
  try { await dropLocalFile(file.fileId, first.chatRef); }
  finally { Object.assign(pageStorage!, { get }); }
  assert.ok(disk.has(file.fileId));
  list(other, moved);
  await dropLocalFile(file.fileId, moved.chatRef);
  assert.equal(disk.has(file.fileId), false);
});

test('both waiters ignore a refusal returned after the pick was discarded', async () => {
  await start();
  const file = stageFile(picked(), first);
  await saveLocalFile(file.fileId);
  during = async () => {
    await new Promise((resolve) => setImmediate(resolve));
    await dropLocalFile(file.fileId, first.chatRef);
    throw new Error('Old refusal');
  };
  await Promise.all([1, 2].map(() => assert.rejects(uploadLocalFile(file, first), { code: 'unavailable' })));
  assert.equal(calls.length, 1);
  assert.equal(disk.has(file.fileId), false);
});

test('the owner’s small task file still goes inline without a chat', async () => {
  await start();
  const file = stageFile(picked());
  assert.equal((await uploadLocalFile(file)).fileId, stored.id);
  assert.deepEqual(calls.map(({ method, params }) => [method, 'conversationId' in params, 'chatRef' in params]), [['files.upload', false, false]]);
  await dropLocalFile(file.fileId);
});
