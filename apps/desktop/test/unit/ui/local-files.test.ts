// The file is local before the first call. Disk and the RPC transport are the only fakes.
// Owns: offline staging, interrupted uploads and recipient changes. Never: real storage or a device.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';

Object.assign(globalThis, { indexedDB: {} });
const { pageStorage } = await import('../../../src/ui/lib/outbox.ts');
const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const { session, loadSession, resetSessionLink } = await import('../../../src/ui/lib/session.ts');
const { CHUNK_BYTES } = await import('../../../src/ui/lib/files.ts');
const { stageFile, isLocalFile, saveLocalFile, uploadLocalFile, dropLocalFile, localFileBlob } = await import('../../../src/ui/lib/local-files.ts');

const { conversations } = await import('../../../src/ui/lib/store.ts');
const first = { conversationId: 'a', chatRef: 'ref:a' }, other = { conversationId: 'b', chatRef: 'ref:b' };
conversations.value = [first, other].map(({ conversationId: id, chatRef }) => ({ id, chatRef } as ConversationSummary));

const disk = new Map<string, unknown>();
let full = false;
Object.assign(pageStorage!, {
  async set(key: string, value: unknown) {
    if (full) throw new Error('full');
    disk.set(key, structuredClone(value));
  },
  async get(key: string) { return structuredClone(disk.get(key)); },
  async remove(key: string) { disk.delete(key); },
  async values() { return []; },
});
const owner = async () => { await loadSession(async () => ({ kind: 'owner', chatRefs: true, secure: true, allowedMethods: [] })); };
const calls: string[] = [];
const ref = { id: 'a'.repeat(64), name: 'one.txt', mime: 'text/plain', size: 3 };
let interrupt = false;
Object.assign(rpc, { call: async (method: string, params: Record<string, unknown>) => {
  calls.push(method);
  if (method === 'files.upload') {
    assert.equal(params.dataBase64, 'b25l');
    return ref;
  }
  assert.equal(method, 'files.uploadChunk');
  if (params.name === ref.name) assert.equal(params.dataBase64, 'b25l');
  if (interrupt) resetSessionLink();
  return params.final ? { file: ref } : {};
} });
const pick = () => stageFile(new File(['one'], ref.name, { type: ref.mime }), first);

test('immediate offline chips, actual bytes persisted, one upload even if Send overtakes the draft save', async () => {
  session.value = { kind: 'owner', chatRefs: true, secure: true, allowedMethods: [] }; // restored offline
  rpc.status.value = 'closed';
  const file = pick(), second = pick();
  assert.ok(isLocalFile(file.fileId));
  assert.notEqual(file.fileId, second.fileId);
  assert.equal(file.name, ref.name);
  await dropLocalFile(second.fileId, first.chatRef);
  assert.ok(!disk.has(second.fileId));
  await saveLocalFile(file.fileId);
  const bytes = (disk.get(file.fileId) as { blob: Blob }).blob;
  assert.equal(await bytes.text(), 'one');
  assert.equal(await (await localFileBlob(file.fileId))?.text(), 'one');
  assert.deepEqual(calls, []);
  rpc.status.value = 'open';
  await assert.rejects(uploadLocalFile(file, first), { code: 'unavailable' }); // no fresh session yet
  await owner();
  await assert.rejects(uploadLocalFile(file, other), /could not be recovered/);
  assert.equal(calls.length, 0);
  const both = await Promise.all([uploadLocalFile(file, first), uploadLocalFile(file, first)]);
  assert.deepEqual(both.map((item) => item.fileId), [ref.id, ref.id]);
  assert.deepEqual(calls, ['files.uploadChunk']);
  await loadSession(async () => ({ kind: 'device', chatRefs: true, device: 'other', secure: true, allowedMethods: [] }));
  assert.equal(await localFileBlob(file.fileId), undefined);
  await assert.rejects(uploadLocalFile(file, first), /could not be recovered/);
  assert.equal(calls.length, 1);
  await owner();
  await dropLocalFile(file.fileId, other.chatRef);
  assert.ok(disk.has(file.fileId), 'another chat cannot release it');
  await dropLocalFile(file.fileId, first.chatRef);
  assert.equal(await localFileBlob(file.fileId), undefined);
});

test('a small task file still goes inline without a chat', async () => {
  calls.length = 0;
  rpc.status.value = 'open';
  await owner();
  const file = stageFile(new File(['one'], ref.name, { type: ref.mime }));
  assert.equal((await uploadLocalFile(file)).fileId, ref.id);
  assert.deepEqual(calls, ['files.upload']);
  await dropLocalFile(file.fileId);
});

test('a session change during a multi-chunk upload stops the next chunk; the retry goes on with that chunk', async () => {
  calls.length = 0;
  rpc.status.value = 'open';
  await owner();
  const file = stageFile(new File([new Uint8Array(CHUNK_BYTES + 1)], 'two.bin'));
  await saveLocalFile(file.fileId);
  interrupt = true;
  try { await assert.rejects(uploadLocalFile(file), { code: 'unavailable' }); }
  finally { interrupt = false; }
  assert.deepEqual(calls, ['files.uploadChunk']);
  await owner();
  assert.equal((await uploadLocalFile(file)).fileId, ref.id);
  assert.equal(calls.length, 2, 'the first chunk is not sent again');
  assert.ok(disk.has(file.fileId));
  await dropLocalFile(file.fileId);
});

test('quota trouble is reported but the bytes are still available to the page', async () => {
  await owner();
  full = true;
  const file = pick();
  try { await assert.rejects(saveLocalFile(file.fileId), /only in memory/); }
  finally { full = false; }
  await saveLocalFile(file.fileId);
  assert.ok(disk.has(file.fileId), 'a later save retries after a quota failure');
  assert.equal(await (await localFileBlob(file.fileId))?.text(), 'one');
  await dropLocalFile(file.fileId, first.chatRef);
});

test('the text-only Store app rejects an audio file before storing it', () => {
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { value: { __AUTARK_IOS_STORE_TEXT_ONLY__: true }, configurable: true });
  try { assert.throws(() => stageFile(new File(['a'], 'memo.wav')), /unavailable/); }
  finally {
    if (prior) Object.defineProperty(globalThis, 'window', prior);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('handoff to the send queue repairs a missing snapshot after a second tab removed the draft', async () => {
  await owner();
  const file = pick();
  await saveLocalFile(file.fileId);
  disk.delete(file.fileId);
  await saveLocalFile(file.fileId);
  assert.equal(await (disk.get(file.fileId) as { blob: Blob }).blob.text(), 'one');
  await dropLocalFile(file.fileId, first.chatRef);
});

test('a person’s device sends a file for its own to-do in chunks, the one way open to it', async () => {
  calls.length = 0;
  rpc.status.value = 'open';
  await loadSession(async () => ({ kind: 'person', person: { id: 'pe_1', name: 'P' }, device: 'd1', secure: true, allowedMethods: [] } as never));
  const file = stageFile(new File(['one'], ref.name, { type: ref.mime }));
  assert.equal((await uploadLocalFile(file)).fileId, ref.id);
  assert.deepEqual(calls, ['files.uploadChunk']);
  await dropLocalFile(file.fileId);
  await owner();
});
