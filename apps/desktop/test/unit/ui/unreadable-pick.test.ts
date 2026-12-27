// A phone can hand over a photo it then refuses to read, and a device can run out of room. Neither may cost the words
// typed beside the file: the chip leaves with a note, the message comes back to the field, the draft is stored without it.
// Owns: these assertions. Never: a real picker, storage or network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Attachment, ConversationSummary } from '../../../src/shared/model/chat.ts';
import type { OutboxLine } from '../../../src/ui/chat/pending-sends.ts';

Object.assign(globalThis, { indexedDB: {} });
const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const { pageStorage } = await import('../../../src/ui/lib/outbox.ts');
const disk = new Map<string, unknown>();
let full = '';
Object.assign(pageStorage!, {
  async get(key: string) { return structuredClone(disk.get(key)); },
  async set(key: string, value: unknown) {
    if (full && key.startsWith(full)) throw new Error('Storage full');
    disk.set(key, structuredClone(value));
  },
  async remove(key: string) { disk.delete(key); },
  async values(prefix: string) { return [...disk].filter(([key]) => key.startsWith(prefix)).map(([, value]) => structuredClone(value)); },
});
const sent: string[] = [];
Object.assign(rpc, {
  onOpen() { return () => undefined; }, on() { return () => undefined; },
  async call(method: string, params: Record<string, unknown>) {
    if (method === 'messages.send') sent.push(String(params.clientId));
    return { ok: true };
  },
});
rpc.status.value = 'closed';
const { conversations } = await import('../../../src/ui/lib/store.ts');
const { recordKey } = await import('../../../src/ui/chat/composer/record-take.ts');
const { draftFor, draftsReady, saveDraftLocally, startDraftSaves, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const { queueLine, startChatOutbox } = await import('../../../src/ui/chat/pending-sends.ts');
const { holdChip, saveLocalFile, stageFile, uploadLocalFile } = await import('../../../src/ui/lib/local-files.ts');
const { withPickedLock } = await import('../../../src/ui/lib/local-file-store.ts');
const { loadSession } = await import('../../../src/ui/lib/session.ts');
const { toasts } = await import('../../../src/ui/lib/toasts.ts');
const target = (conversationId: string) => ({ conversationId, chatRef: 'ref:' + conversationId });
conversations.value = ['late', 'gone', 'mixed', 'alone', 'tight', 'restart', 'up'].map((id) =>
  ({ id, chatRef: target(id).chatRef } as ConversationSummary));
const who = async (device: string) => {
  await loadSession(async () => ({ kind: 'device', device, chatRefs: true, secure: true, allowedMethods: [] }));
  await draftsReady();
  await withPickedLock(async () => {});
};
await who('A');
startDraftSaves();
startChatOutbox();

const make = (id: string, text: string, attachments: Attachment[]): OutboxLine => ({
  id: 'msg_' + id, recordKey: recordKey(id), ...target(id), at: Date.now(), text, attachments, level: 'normal', body: text, mentions: [], as: 'normal',
});
const pick = (chat: string, name: string) => stageFile(new File(['abc'], name, { type: 'image/png' }), target(chat));
/** What a phone does with a photo that changed after the pick: the File is there, but each read of it fails (or the first `times`). */
const unreadable = (chat: string, name: string, times = Infinity) => {
  const file = new File(['abc'], name, { type: 'image/png' });
  let reads = 0;
  const part = file.slice.bind(file);
  const arrayBuffer = () => Promise.reject(new DOMException('The file could not be read.', 'NotReadableError'));
  Object.defineProperties(file, { arrayBuffer: { value: arrayBuffer }, slice: { value: (...at: number[]) => ++reads <= times ? { arrayBuffer } : part(...at) } });
  return { chip: stageFile(file, target(chat)), reads: () => reads };
};
const takeOut = (chat: string, chip: Attachment) => () => {
  const { attachments } = draftFor(chat).peek();
  const left = attachments.filter((file) => file !== chip);
  if (left.length === attachments.length) return false;
  updateDraft(chat, { attachments: left });
  return true;
};
const notes = (chat: string) => toasts.peek().filter((toast) => toast.conversationId === chat);
type Kept = { text: string; attachments: unknown[]; lost?: string[] };
const draftKey = (chat: string) => 'picked-draft-v2:device%3AA/' + encodeURIComponent(target(chat).chatRef);
const storedDraft = (chat: string) => disk.get(draftKey(chat)) as Kept | undefined;

test('a photo the phone is still writing is read again and stored', async () => {
  const { chip, reads } = unreadable('late', 'late.png', 1);
  await saveLocalFile(chip.fileId);
  assert.equal(reads(), 2);
  assert.equal(await (disk.get(chip.fileId) as { blob: Blob }).blob.text(), 'abc');
});

test('a photo nobody can read leaves the field with a note; one removed meanwhile says nothing', async () => {
  const { chip } = unreadable('gone', 'gone.png');
  const good = pick('gone', 'good.png');
  updateDraft('gone', { text: 'words', attachments: [chip, good] });
  await holdChip(chip, takeOut('gone', chip), 'gone');
  assert.deepEqual(draftFor('gone').peek().attachments, [good]);
  assert.equal(draftFor('gone').peek().text, 'words');
  assert.deepEqual(notes('gone').map((toast) => [toast.title, toast.body]), [['gone.png could not be read', 'Please add it again.']]);
  await holdChip(chip, takeOut('gone', chip), 'gone');
  assert.equal(notes('gone').length, 1);
});

test('sent offline with an unreadable photo: words and the other photo are back in the field and on this device', async () => {
  const { chip } = unreadable('mixed', 'bad.png');
  const good = pick('mixed', 'good.png');
  await saveLocalFile(good.fileId);
  assert.equal(await queueLine(make('mixed', 'typed words', [chip, good])), false);
  const field = draftFor('mixed').peek();
  assert.equal(field.text, 'typed words');
  assert.deepEqual(field.attachments, [good]);
  assert.match(field.notSent ?? '', /bad\.png could not be read.*back in the field\. Please add bad\.png again\.$/);
  assert.equal(storedDraft('mixed')?.text, 'typed words');
  assert.deepEqual(storedDraft('mixed')?.attachments, [good]);
  assert.ok(!disk.has(`chat-v2:${recordKey('mixed')}:msg_mixed`));
  assert.deepEqual(sent, []);
});

test('an unreadable photo sent alone: a lasting note, no empty message in the field, nothing left to retry', async () => {
  const { chip } = unreadable('alone', 'only.png');
  assert.equal(await queueLine(make('alone', '', [chip])), false);
  assert.deepEqual(draftFor('alone').peek().attachments, []);
  assert.equal(draftFor('alone').peek().text, '');
  const [note] = notes('alone');
  assert.equal(note?.title, 'This message could not be sent');
  assert.match(note?.body ?? '', /only\.png/);
  assert.doesNotMatch(note?.body ?? '', /back in the field/);
  assert.ok(!disk.has(`chat-v2:${recordKey('alone')}:msg_alone`));
});

test('no room for the photo: the stored draft still has the words, and after a restart the field names what is missing', async () => {
  full = 'picked/';
  const chip = pick('tight', 'big.png');
  updateDraft('tight', { text: 'long thought', attachments: [chip] });
  assert.equal(await saveDraftLocally('tight'), false);
  assert.equal(storedDraft('tight')?.text, 'long thought');
  assert.deepEqual([storedDraft('tight')?.attachments, storedDraft('tight')?.lost], [[], ['big.png']]);
  assert.deepEqual(draftFor('tight').peek().attachments, [chip], 'this page still has it');
  const copy = { ...storedDraft('tight')!, ...target('restart'), revision: 'before the restart' };
  await who('B');
  disk.set(draftKey('restart'), copy);
  await who('A');
  assert.equal(draftFor('restart').peek().text, 'long thought');
  assert.match(draftFor('restart').peek().notSent ?? '', /^Not kept on this device: big\.png\./);
  full = '';
});

test('a photo that became unreadable before its upload is refused, not tried for ever', async () => {
  rpc.status.value = 'open';
  await who('A');
  const { chip } = unreadable('up', 'moved.png');
  await assert.rejects(uploadLocalFile(chip, target('up')), /moved\.png could not be read/);
  rpc.status.value = 'closed';
});
