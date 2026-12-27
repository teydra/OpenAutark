// What another window or the chat outbox can change while a cold page is recovering a draft.
// Owns: the ordering at the file lock, summary resolution and upload. Never: real storage or a PC.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickedKey, plainKey, ref, showChats, target } from './bound-draft-chats.ts';

Object.assign(globalThis, { indexedDB: {} });
const { pageStorage } = await import('../../../src/ui/lib/outbox.ts');
const disk = new Map<string, unknown>();
Object.assign(pageStorage!, {
  async set(key: string, value: unknown) { disk.set(key, structuredClone(value)); },
  async get(key: string) { return structuredClone(disk.get(key)); },
  async remove(key: string) { disk.delete(key); },
  async values(prefix: string) { return [...disk].filter(([key]) => key.startsWith(prefix)).map(([, row]) => structuredClone(row)); },
});
const { loadSession } = await import('../../../src/ui/lib/session.ts');
const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const { recordKeyFor } = await import('../../../src/ui/pwa/take-rows.ts');
const { withPickedLock } = await import('../../../src/ui/lib/local-file-store.ts');
const { stageFile, saveLocalFile } = await import('../../../src/ui/lib/local-files.ts');
const saves: [string, string][] = [], uploads: string[] = [];
let uploading = (_chat: string) => {};
Object.assign(rpc, { async call(method: string, params: { conversationId: string; text: string }) {
  if (method === 'files.uploadChunk') {
    uploads.push(params.conversationId);
    uploading(params.conversationId);
    return { file: { id: 'a'.repeat(64), name: 'one.txt', mime: 'text/plain', size: 3 } };
  }
  if (method === 'ui.saveDraft') saves.push([params.conversationId, params.text]);
  return { ok: true };
} });
const owner = () => loadSession(async () => ({ kind: 'owner', secure: true, allowedMethods: [], chatRefs: true }));
const tick = () => new Promise<void>((done) => setImmediate(done));
async function untilSaved(count: number) {
  for (let i = 0; i < 200 && saves.length < count; i++) await new Promise((done) => setTimeout(done, 5));
  await withPickedLock(async () => {});
}
async function fresh(name: string) {
  rpc.status.value = 'closed';
  disk.clear();
  saves.length = uploads.length = 0;
  await owner();
  return await import(new URL(`../../../src/ui/chat/composer/draft.ts?${name}`, import.meta.url).href) as typeof import('../../../src/ui/chat/composer/draft.ts');
}
const words = (chat: string, at: number) => ({ ...target(chat), at, rev: 'page/' + at, text: chat, attachments: [] });
const picked = async (chat: string, at: number) => {
  const file = stageFile(new File(['one'], 'one.txt', { type: 'text/plain' }), target(chat));
  await saveLocalFile(file.fileId);
  const row = { ...words(chat, at), scope: 'owner', attachments: [file], revision: 'page/' + at };
  disk.set(pickedKey('owner', chat), row);
  return row;
};
function line(chat: string, at: number) {
  const recordKey = recordKeyFor('owner', ref(chat)), id = 'msg_' + chat;
  const row = words(chat, at);
  const key = 'chat-v2:' + recordKey + ':' + id;
  disk.set(key, { ...row, body: row.text, recordKey, id, draftRevisions: [row.rev] });
  return key;
}

test('replay removes a sent line while the file lock waits: plain words, a pick and a late summary all stay sent', async () => {
  const page = await fresh('proof');
  await showChats('early', 'during', 'picture');
  disk.set(plainKey('owner', 'early'), words('early', 1));
  disk.set(plainKey('owner', 'during'), words('during', 2));
  disk.set(plainKey('owner', 'late'), words('late', 3));
  await picked('picture', 4);
  const sent = [line('early', 1), line('late', 3), line('picture', 4)];
  const gate = Promise.withResolvers<void>();
  const locked = withPickedLock(() => gate.promise);
  page.startDraftSaves();
  await tick();
  for (const key of sent) disk.delete(key);
  line('during', 2); // the second read must also see a line that was not there at startup
  gate.resolve();
  await locked;
  await page.draftsReady();
  await showChats('early', 'during', 'picture', 'late');
  await page.draftsReady();
  for (const chat of ['early', 'during', 'picture', 'late']) {
    assert.equal(page.draftText(chat), '', chat);
    assert.deepEqual(page.draftFor(chat).peek().attachments, []);
  }
  rpc.status.value = 'open';
  await owner();
  await untilSaved(4);
  assert.deepEqual(saves.sort(), [['during', ''], ['early', ''], ['late', ''], ['picture', '']]);
  assert.deepEqual(uploads, []);
});

test('a replaced picked slot is checked before uploading and again before committing the draft', async () => {
  const page = await fresh('overtaken');
  await showChats('before', 'middle', 'after');
  const before = await picked('before', 1), middle = await picked('middle', 2);
  disk.set(plainKey('owner', 'after'), words('after', 3));
  page.startDraftSaves();
  await page.draftsReady();
  const replace = (row: typeof before) => disk.set(pickedKey('owner', row.conversationId), {
    ...row, revision: 'other/1', rev: 'other/1', text: 'replacement', synced: true,
  });
  replace(before);
  uploading = (chat) => { if (chat === 'middle') replace(middle); };
  rpc.status.value = 'open';
  await owner();
  await untilSaved(1);
  assert.deepEqual(uploads, ['middle']);
  assert.deepEqual(saves, [['after', 'after']], 'the other chat still synced');
  for (const chat of ['before', 'middle']) assert.equal((disk.get(pickedKey('owner', chat)) as { text: string }).text, 'replacement');
});
