// Owns: a picked draft through PC sync, offline restart, a change of identity and queue handoff.
// Never: a real connection or device.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickedKey, plainKey, ref, showChats, target } from './bound-draft-chats.ts';
import type { Attachment } from '../../../src/shared/model/chat.ts';

Object.assign(globalThis, { indexedDB: {} });
const { recordKeyFor } = await import('../../../src/ui/pwa/take-rows.ts');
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
const uploads: Array<{ conversationId: string; chatRef: string }> = [];
const pcTexts = new Map<string, string>();
Object.assign(rpc, { call: async (method: string, params: { conversationId: string; chatRef: string; text: string; attachments: Attachment[] }) => {
  if (method === 'files.uploadChunk') {
    uploads.push({ conversationId: params.conversationId, chatRef: params.chatRef });
    return { file: { id: 'a'.repeat(64), name: 'one.txt', mime: 'text/plain', size: 3 } };
  }
  if (method === 'ui.saveDraft') { saves.push(params.attachments); pcTexts.set(params.conversationId, params.text); }
  return { ok: true };
} });
const { startDraftSaves, draftFor, updateDraft, saveDraftLocally, heldDrafts } = await import('../../../src/ui/chat/composer/draft.ts');
const { withPickedLock } = await import('../../../src/ui/lib/local-file-store.ts');
await showChats('ch_pick', 'two-pages', 'again', 'two-picks', 'both-left', 'words-left', 'crossing', 'joined', 'left',
  'kept', 'both', 'typed', 'typed-saved', 'pinned', 'last-words');

/** A bound line another tab left in the owner's queue. */
function queue(chat: string, id: string, attachments: Attachment[], text = '', draftRevisions: string[] = [], refused?: string): string {
  const recordKey = recordKeyFor('owner', ref(chat));
  const key = 'chat-v2:' + recordKey + ':' + id;
  disk.set(key, { ...target(chat), id, recordKey, at: 1, text, body: text, attachments, level: 'normal', as: 'normal',
    mentions: [], draftRevisions, refused });
  return key;
}

const who = async (device: string) => {
  await loadSession(async () => ({ kind: 'device', device, secure: true, chatRefs: true, allowedMethods: ['ui.saveDraft', 'files.uploadChunk'] }));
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
  const chip = stageFile(new File(['one'], 'one.txt'), target(chat));
  updateDraft(chat, { text: 'one', attachments: [chip] });
  assert.equal(await saveDraftLocally(chat), true);
  await waitFor(() => saves.length === 1 && [...disk.values()].some((value) => (value as { synced?: boolean }).synced));
  assert.deepEqual(uploads, [target(chat)]);
  assert.equal(saves[0]?.[0]?.fileId, 'a'.repeat(64), 'PC gets a PC id');
  assert.equal(heldDrafts().draftFiles[chat], undefined, 'no dangling chip in snapshots');
  assert.ok(disk.has(chip.fileId));
  assert.ok(disk.has(pickedKey('device:A', chat)));
  rpc.status.value = 'closed';
  await who('B');
  assert.deepEqual(draftFor(chat).peek().attachments, []);
  const other = stageFile(new File(['two'], 'two.txt'), target(chat));
  updateDraft(chat, { attachments: [other] });
  assert.equal(await saveDraftLocally(chat), true);
  await who('A');
  assert.deepEqual(draftFor(chat).peek().attachments, [chip]);
  assert.equal(await (await localFileBlob(chip.fileId))?.text(), 'one');
  queue(chat, 'msg_waiting', [chip]);
  updateDraft(chat, { attachments: [] });
  await waitFor(() => !disk.has(pickedKey('device:A', chat)));
  await withPickedLock(async () => {});
  assert.ok(disk.has(chip.fileId), 'a pending Send owns the bytes');
});

test('a late PC save and then a text-only Send in a second tab leave the first tab’s picks intact', async () => {
  const { writeSave, finishSave, keyOf } = await import('../../../src/ui/chat/composer/draft-store.ts');
  const chat = 'two-pages';
  const file = stageFile(new File(['fresh'], 'fresh.txt'), target(chat));
  const a = { ...target(chat), scope: 'device:A', at: 1, text: 'first', attachments: [file], synced: false };
  await withPickedLock(() => writeSave(a));
  const key = 'picked-draft-v2:' + keyOf(a);
  const other = { ...a, text: 'another tab', revision: 'newer' };
  disk.set(key, structuredClone(other));
  a.synced = true;
  await withPickedLock(() => finishSave(a));
  assert.deepEqual(disk.get(key), other);
  const b = { ...target(chat), scope: 'device:A', at: 2, text: 'second', attachments: [] };
  await withPickedLock(() => writeSave(b));
  assert.notEqual(keyOf(a), keyOf(b));
  await withPickedLock(() => finishSave(b));
  assert.deepEqual(disk.get(key), other, 'the clear only retired its own save');
});

test('each queued message and refused handback keeps the bytes until the last reference goes', async () => {
  const { releaseChatFiles } = await import('../../../src/ui/chat/composer/draft.ts');
  const { saveLocalFile } = await import('../../../src/ui/lib/local-files.ts');
  const file = stageFile(new File(['data'], 'proof.txt'), target('again'));
  await saveLocalFile(file.fileId);
  const key = queue('again', 'msg_other', [file], '', [], 'returned');
  await releaseChatFiles([file], undefined, ref('again'));
  assert.ok(disk.has(file.fileId));
  disk.delete(key);
  await releaseChatFiles([file], undefined, ref('again'));
  assert.equal(disk.has(file.fileId), false);
});

test('a Send from another tab does not discard a sibling draft with another file', async () => {
  const { saveLocalFile } = await import('../../../src/ui/lib/local-files.ts');
  rpc.status.value = 'closed';
  startDraftSaves();
  await who('shared');
  const chat = 'two-picks';
  const picks = ['a', 'b'].map((name) => stageFile(new File([name], name), target(chat)));
  for (const file of picks) await saveLocalFile(file.fileId);
  disk.set(pickedKey('device:shared', chat), { ...target(chat), scope: 'device:shared', rev: 'r', revision: 'r', text: 'both', at: 5, attachments: picks });
  queue(chat, 'msg_only_first', [picks[0]]);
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
  const file = stageFile(new File(['x'], 'x'), target('both-left'));
  await saveLocalFile(file.fileId);
  const row = (conversationId: string, revision: string, at: number, text: string, attachments: Attachment[], slot?: string) => {
    const save = { ...target(conversationId), scope: 'device:crash', slot, revision, rev: revision, at, text, attachments };
    disk.set('picked-draft-v2:' + keyOf(save), save);
    return 'picked-draft-v2:' + keyOf(save);
  };
  const sent = row('both-left', 'sent', 1, 'went out', [file]);
  const sibling = row('both-left', 'other', 2, 'still writing', [file], 'second-page');
  const words = row('words-left', 'words', 1, 'went out too', []);
  const first = queue('both-left', 'msg_l1', [file], 'went out', ['sent']);
  const second = queue('words-left', 'msg_l2', [], 'went out too', ['words']);
  await who('elsewhere');
  await who('crash');
  assert.equal(draftFor('both-left').peek().text, 'still writing');
  assert.deepEqual(draftFor('both-left').peek().attachments, [file]);
  assert.deepEqual([disk.has(sent), disk.has(sibling)], [false, true]);
  assert.equal(draftFor('words-left').peek().text, '');
  pcTexts.set('words-left', 'went out too'); // the PC's own copy from before the Send
  rpc.status.value = 'open';
  updateDraft('words-left', {});
  await saveDraftLocally('words-left');
  await waitFor(() => pcTexts.get('words-left') === '');
  assert.equal((disk.get(words) as { text?: string } | undefined)?.text ?? '', '');
  disk.delete(first);
  disk.delete(second);
});

/** A file as an earlier page of this device left it on the disk. */
const storedFile = (device: string, conversationId: string): Attachment => {
  const scope = 'device:' + device, file = { fileId: `picked/${encodeURIComponent(scope)}/ref/${encodeURIComponent(ref(conversationId))}/up_${conversationId}`, name: 'old.png', mime: 'image/png', size: 3 };
  disk.set(file.fileId, { blob: new Blob(['old'], { type: file.mime }), name: file.name, ...target(conversationId), scope });
  return file;
};
const plainRow = (device: string, chat: string) => plainKey('device:' + device, chat);
const pickRow = (device: string, chat: string) => pickedKey('device:' + device, chat);

test('a picked file that joins a draft and leaves it again: one row at a time, and each says which was later', async () => {
  const { wasBefore } = await import('../../../src/ui/chat/composer/draft-rows.ts');
  rpc.status.value = 'closed';
  startDraftSaves();
  await who('cross');
  const chat = 'crossing', plain = plainRow('cross', chat), picked = pickRow('cross', chat);
  const rev = (key: string) => (disk.get(key) as { rev?: string } | undefined)?.rev;
  updateDraft(chat, { text: 'words' });
  assert.equal(await saveDraftLocally(chat), true);
  const first = rev(plain);
  assert.ok(first && !disk.has(picked));
  const file = stageFile(new File(['x'], 'x.png', { type: 'image/png' }), target(chat));
  updateDraft(chat, { attachments: [file] });
  assert.equal(await saveDraftLocally(chat), true);
  const second = rev(picked);
  assert.ok(!disk.has(plain) && wasBefore(first, second));
  updateDraft(chat, { attachments: [] });
  assert.equal(await saveDraftLocally(chat), true);
  assert.ok(!disk.has(picked) && wasBefore(second, rev(plain)));
  await waitFor(() => !disk.has(file.fileId));
});

test('a page that ended between those two writes: the later draft comes back, with its file or without', async () => {
  rpc.status.value = 'closed';
  startDraftSaves();
  const scope = 'device:killed';
  const [joined, left] = [storedFile('killed', 'joined'), storedFile('killed', 'left')];
  disk.set(plainRow('killed', 'joined'), { ...target('joined'), at: 1, rev: 'req_a/1', text: 'before the file', attachments: [] });
  disk.set(pickRow('killed', 'joined'), { ...target('joined'), scope, at: 2, rev: 'req_a/2', revision: 'req_a/2', text: 'with the file', attachments: [joined] });
  disk.set(pickRow('killed', 'left'), { ...target('left'), scope, at: 3, rev: 'req_a/3', revision: 'req_a/3', text: 'with the file', attachments: [left] });
  disk.set(plainRow('killed', 'left'), { ...target('left'), at: 4, rev: 'req_a/4', text: 'after the file', attachments: [] });
  await who('killed');
  await waitFor(() => draftFor('left').peek().text !== '');
  assert.deepEqual([draftFor('joined').peek().text, draftFor('joined').peek().attachments], ['with the file', [joined]]);
  assert.deepEqual([draftFor('left').peek().text, draftFor('left').peek().attachments], ['after the file', []]);
  await waitFor(() => !disk.has(left.fileId));
  assert.deepEqual([disk.has(pickRow('killed', 'left')), disk.has(joined.fileId)], [false, true]);
  await waitFor(() => !disk.has(plainRow('killed', 'joined'))); // the earlier words do not come back later
  assert.ok(disk.has(pickRow('killed', 'joined')));
});

test('bound words kept beside the picks: they are the field again, and never come back over later words', async () => {
  rpc.status.value = 'closed';
  startDraftSaves();
  const device = 'updated', scope = 'device:updated';
  const before = (chat: string) => { disk.set(pickRow(device, chat), { ...target(chat), scope, rev: 'up_' + chat, revision: 'up_' + chat, at: 1, text: 'from before', attachments: [] }); };
  for (const chat of ['kept', 'both', 'typed', 'typed-saved']) before(chat);
  disk.set(plainRow(device, 'both'), { ...target('both'), at: 2, rev: 'req_b/1', text: 'later words', attachments: [] });
  const arrives = loadSession(async () => ({ kind: 'device', device, secure: true, chatRefs: true, allowedMethods: ['ui.saveDraft', 'files.uploadChunk'] }));
  await arrives;
  updateDraft('typed', { text: 'faster than the disk' }); // its save is still to come
  updateDraft('typed-saved', { text: 'faster than the disk' });
  const saved = saveDraftLocally('typed-saved'); // its save is on its way
  await waitFor(() => draftFor('both').peek().text !== '');
  assert.equal(draftFor('kept').peek().text, 'from before');
  assert.equal(draftFor('both').peek().text, 'later words');
  assert.equal(await saved, true);
  for (const chat of ['kept', 'typed']) {
    updateDraft(chat, { text: draftFor(chat).peek().text + ', and on' });
    assert.equal(await saveDraftLocally(chat), true);
  }
  await waitFor(() => !disk.has(pickRow(device, 'typed-saved')));
  for (const chat of ['kept', 'both', 'typed', 'typed-saved']) assert.equal(disk.has(pickRow(device, chat)), false, chat);
  const text = (chat: string) => (disk.get(plainRow(device, chat)) as { text?: string } | undefined)?.text;
  assert.deepEqual(['kept', 'both', 'typed', 'typed-saved'].map(text), ['from before, and on', 'later words', 'faster than the disk, and on', 'faster than the disk']);
});

test('a restored picture that another page let go of is written again with the next file', async () => {
  rpc.status.value = 'closed';
  startDraftSaves();
  await who('pin');
  const chat = 'pinned';
  const old = storedFile('pin', chat);
  disk.set(pickRow('pin', chat), { ...target(chat), scope: 'device:pin', rev: 'r', revision: 'r', at: 1, text: 'two', attachments: [old] });
  await who('elsewhere');
  await who('pin');
  assert.deepEqual(draftFor(chat).peek().attachments, [old]);
  disk.delete(old.fileId); // another page sent or removed its copy
  const next = stageFile(new File(['new'], 'new.png', { type: 'image/png' }), target(chat));
  updateDraft(chat, { attachments: [old, next] });
  assert.equal(await saveDraftLocally(chat), true);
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
