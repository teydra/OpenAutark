// Owns: a picked draft through PC sync, offline restart, a change of identity and queue handoff.
// Never: a real connection or device.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Attachment } from '../../../src/shared/model/chat.ts';

Object.assign(globalThis, { indexedDB: {} });
const { pageStorage } = await import('../../../src/ui/lib/outbox.ts');
const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const { loadSession } = await import('../../../src/ui/lib/session.ts');
const { stageFile, localFileBlob } = await import('../../../src/ui/lib/local-files.ts');
const disk = new Map<string, unknown>();
Object.assign(pageStorage!, {
  async set(key: string, value: unknown) { disk.set(key, structuredClone(value)); },
  async get(key: string) { return structuredClone(disk.get(key)); },
  async remove(key: string) { disk.delete(key); },
  async values(prefix: string) { return [...disk].filter(([key]) => key.startsWith(prefix)).map(([, value]) => structuredClone(value)); },
});
const saves: Attachment[][] = [];
const pcTexts = new Map<string, string>();
Object.assign(rpc, { call: async (method: string, params: { conversationId: string; text: string; attachments: Attachment[] }) => {
  if (method === 'files.upload') return { id: 'a'.repeat(64), name: 'one.txt', mime: 'text/plain', size: 3 };
  if (method === 'ui.saveDraft') { saves.push(params.attachments); pcTexts.set(params.conversationId, params.text); }
  return { ok: true };
} });
const { startDraftSaves, draftFor, updateDraft, persistRestoredDraft, heldDrafts } = await import('../../../src/ui/chat/composer/draft.ts');
const { withPickedLock } = await import('../../../src/ui/lib/local-file-store.ts');
const who = async (device: string) => {
  await loadSession(async () => ({ kind: 'device', device, secure: true, allowedMethods: [] }));
  await withPickedLock(async () => {});
};
const waitFor = async (done: () => boolean) => {
  for (let i = 0; i < 100 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(done(), 'in time');
};

test('a remote draft acknowledgement leaves a local draft and its bytes; another pairing cannot see or replace it', async () => {
  rpc.status.value = 'open';
  startDraftSaves();
  await who('A');
  const chat = 'ch_pick';
  const chip = stageFile(new File(['one'], 'one.txt'), { conversationId: chat });
  updateDraft(chat, { text: 'one', attachments: [chip] });
  assert.equal(await persistRestoredDraft(chat), true);
  await waitFor(() => saves.length === 1 && [...disk.values()].some((value) => (value as { synced?: boolean }).synced));
  assert.equal(saves[0]?.[0]?.fileId, 'a'.repeat(64), 'PC gets a PC id');
  assert.equal(heldDrafts().draftFiles[chat], undefined, 'no dangling chip in snapshots');
  assert.ok(disk.has(chip.fileId));
  rpc.status.value = 'closed';
  await who('B');
  assert.deepEqual(draftFor(chat).peek().attachments, []);
  const other = stageFile(new File(['two'], 'two.txt'), { conversationId: chat });
  updateDraft(chat, { attachments: [other] });
  assert.equal(await persistRestoredDraft(chat), true);
  await who('A');
  assert.deepEqual(draftFor(chat).peek().attachments, [chip]);
  assert.equal(await (await localFileBlob(chip.fileId))?.text(), 'one');
  disk.set('chat:waiting', { attachments: [chip] });
  updateDraft(chat, { attachments: [] });
  await waitFor(() => !disk.has('draft:device%3AA/ch_pick'));
  await withPickedLock(async () => {});
  assert.ok(disk.has(chip.fileId), 'a pending Send owns the bytes');
});

test('a late PC save and then a text-only Send in a second tab leave the first tab’s picks intact', async () => {
  const { writeSave, finishSave, keyOf } = await import('../../../src/ui/chat/composer/draft-store.ts');
  const chat = 'two-pages';
  const file = stageFile(new File(['fresh'], 'fresh.txt'), { conversationId: chat });
  const a = { conversationId: chat, scope: 'device:A', at: 1, text: 'first', attachments: [file], synced: false };
  await withPickedLock(() => writeSave(a));
  const key = 'draft:' + keyOf(a);
  const other = { ...a, text: 'another tab', revision: 'newer' };
  disk.set(key, structuredClone(other));
  a.synced = true;
  await withPickedLock(() => finishSave(a));
  assert.deepEqual(disk.get(key), other);
  const b = { conversationId: chat, scope: 'device:A', at: 2, text: 'second', attachments: [] };
  await withPickedLock(() => writeSave(b));
  assert.notEqual(keyOf(a), keyOf(b));
  await withPickedLock(() => finishSave(b));
  assert.deepEqual(disk.get(key), other, 'the clear only retired its own save');
});

test('each queued message and refused handback keeps the bytes until the last reference goes', async () => {
  const { releaseChatFiles } = await import('../../../src/ui/chat/composer/draft.ts');
  const { saveLocalFile } = await import('../../../src/ui/lib/local-files.ts');
  const file = stageFile(new File(['data'], 'proof.txt'), { conversationId: 'again' });
  await saveLocalFile(file.fileId);
  disk.set('chat:other', { id: 'other', refused: 'returned', attachments: [file] });
  await releaseChatFiles([file]);
  assert.ok(disk.has(file.fileId));
  disk.delete('chat:other');
  await releaseChatFiles([file]);
  assert.equal(disk.has(file.fileId), false);
});

test('a Send from another tab does not discard a sibling draft with another file', async () => {
  const { saveLocalFile } = await import('../../../src/ui/lib/local-files.ts');
  rpc.status.value = 'closed';
  startDraftSaves();
  await who('shared');
  const chat = 'two-picks';
  const picks = ['a', 'b'].map((name) => stageFile(new File([name], name), { conversationId: chat }));
  for (const file of picks) await saveLocalFile(file.fileId);
  disk.set('draft:device%3Ashared/' + chat, { conversationId: chat, scope: 'device:shared', text: 'both', at: 5, attachments: picks });
  disk.set('chat:only-first', { id: 'only-first', conversationId: chat, attachments: [picks[0]] });
  await who('elsewhere');
  await who('shared');
  assert.deepEqual(draftFor(chat).peek().attachments, picks);
  assert.equal(await (await localFileBlob(picks[1]!.fileId))?.text(), 'b');
});

test('after a crash in the middle of a Send its draft stays sent; an independent newer one with the same file comes back', async () => {
  const { keyOf } = await import('../../../src/ui/chat/composer/draft-store.ts');
  const { saveLocalFile } = await import('../../../src/ui/lib/local-files.ts');
  rpc.status.value = 'closed';
  startDraftSaves();
  await who('crash');
  const file = stageFile(new File(['x'], 'x'), { conversationId: 'both-left' });
  await saveLocalFile(file.fileId);
  const row = (conversationId: string, revision: string, at: number, text: string, attachments: Attachment[], slot?: string) => {
    const save = { conversationId, scope: 'device:crash', slot, revision, at, text, attachments };
    disk.set('draft:' + keyOf(save), save);
    return 'draft:' + keyOf(save);
  };
  const sent = row('both-left', 'sent', 1, 'went out', [file]);
  const sibling = row('both-left', 'other', 2, 'still writing', [file], 'second-page');
  const words = row('words-left', 'words', 1, 'went out too', []);
  disk.set('chat:l1', { id: 'l1', conversationId: 'both-left', at: 1, text: 'went out', body: 'went out', attachments: [file], draftRevisions: ['sent'] });
  disk.set('chat:l2', { id: 'l2', conversationId: 'words-left', at: 1, text: 'went out too', body: 'went out too', attachments: [], draftRevisions: ['words'] });
  await who('elsewhere');
  await who('crash');
  assert.equal(draftFor('both-left').peek().text, 'still writing');
  assert.deepEqual(draftFor('both-left').peek().attachments, [file]);
  assert.deepEqual([disk.has(sent), disk.has(sibling)], [false, true]);
  assert.equal(draftFor('words-left').peek().text, '');
  pcTexts.set('words-left', 'went out too'); // the PC's own copy from before the Send
  rpc.status.value = 'open';
  updateDraft('words-left', {});
  await persistRestoredDraft('words-left');
  await waitFor(() => pcTexts.get('words-left') === '');
  assert.equal((disk.get(words) as { text?: string } | undefined)?.text ?? '', '');
  disk.delete('chat:l1');
  disk.delete('chat:l2');
});

test('a restored picture that another page let go of is written again with the next file', async () => {
  rpc.status.value = 'closed';
  startDraftSaves();
  await who('pin');
  const chat = 'pinned';
  const old = { fileId: 'picked/device%3Apin/up_old', name: 'old.png', mime: 'image/png', size: 3 };
  disk.set(old.fileId, { blob: new Blob(['old'], { type: old.mime }), name: old.name, conversationId: chat, scope: 'device:pin' });
  disk.set('draft:device%3Apin/' + chat, { conversationId: chat, scope: 'device:pin', revision: 'r', at: 1, text: 'two', attachments: [old] });
  await who('elsewhere');
  await who('pin');
  assert.deepEqual(draftFor(chat).peek().attachments, [old]);
  disk.delete(old.fileId); // another page sent or removed its copy
  const next = stageFile(new File(['new'], 'new.png', { type: 'image/png' }), { conversationId: chat });
  updateDraft(chat, { attachments: [old, next] });
  assert.equal(await persistRestoredDraft(chat), true);
  assert.equal(await (disk.get(old.fileId) as { blob: Blob }).blob.text(), 'old');
  assert.ok(disk.has(next.fileId));
});

test('words typed right before a change of person stay a draft of their own person', async () => {
  rpc.status.value = 'closed';
  startDraftSaves();
  await who('first');
  updateDraft('last-words', { text: 'not saved yet' });
  await who('second');
  assert.equal(draftFor('last-words').peek().text, '');
  await who('first');
  assert.equal(draftFor('last-words').peek().text, 'not saved yet');
});
