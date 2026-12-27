// What 0.3.76-beta.10 left unsent on a device comes back after the update: into the field of the chat it was written in, or as a line
// to take back. Nothing is sent by it, and what cannot be placed stays as it is.
// Owns: these assertions. Never: a real runtime (rpc.call is a fake; IndexedDB is the one in memory).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatRefOf } from '../../../src/shared/model/chat-ref.ts';
import { installFakeIdb } from '../../helpers/fake-idb.ts';

const db = installFakeIdb();
const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const calls: string[] = [];
(rpc as unknown as { call: unknown }).call = async (method: string) => { calls.push(method); return { ok: true }; };

const { session } = await import('../../../src/ui/lib/session.ts');
const { conversations, messagesFor, route } = await import('../../../src/ui/lib/store.ts');
const { toasts } = await import('../../../src/ui/lib/toasts.ts');
const { startChatOutbox } = await import('../../../src/ui/chat/pending-sends.ts');
const { draftFor, startDraftSaves, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const { recordKeyFor } = await import('../../../src/ui/pwa/take-rows.ts');

const BEGAN = 1_000, WROTE = 2_000, SCOPE = 'device:dev_1', AUTHOR = 'owner';
const ref = (chat: string, began = BEGAN) => chatRefOf(chat, began);
const words = (chat: string) => draftFor(chat).peek().text;
const filesIn = (chat: string) => draftFor(chat).peek().attachments;
const slot = (chat: string, scope = SCOPE) => `draft:${encodeURIComponent(scope)}/${chat}`;
const has = (key: string) => db.data.has(key);
const lineRow = (id: string) => [...db.data].find(([key, value]) => key.startsWith('chat-v2:') && (value as { id?: string }).id === id)?.[1] as Record<string, unknown> | undefined;

const draft = (chat: string, text: string, more: object = {}) => ({ conversationId: chat, at: WROTE, text, attachments: [], level: 'normal', scope: SCOPE, ...more });
const line = (id: string, chat: string, text: string, more: object = {}) =>
  ({ id, conversationId: chat, at: WROTE, text, body: text, attachments: [], secrets: [], level: 'normal', mentions: [], as: 'normal', ...more });
/** A picked file as that version kept it: the chip and its bytes. */
function pick(chat: string, scope = SCOPE) {
  const file = { fileId: `picked/${encodeURIComponent(scope)}/up_${chat}`, name: `${chat}.png`, mime: 'image/png', size: 5 };
  db.data.set(file.fileId, { blob: new Blob(['photo'], { type: file.mime }), name: file.name, conversationId: chat, scope });
  return file;
}
function piece(id: string, owner?: string) {
  const name = `${id}.wav`;
  db.data.set('dictation:' + id, { key: id, name, size: 5, at: WROTE, ...(owner ? { owner } : {}), blob: new Blob(['sound'], { type: 'audio/wav' }) });
  return { fileId: 'held/' + id, name, mime: 'audio/wav', size: 5 };
}

/** A page start: the module as it is after a reload, over the same storage. */
let pages = 0;
async function open(): Promise<void> {
  const path: string = `../../../src/ui/chat/earlier-unsent.ts?page=${++pages}`;
  const page = await import(path) as typeof import('../../../src/ui/chat/earlier-unsent.ts');
  page.startEarlierUnsent();
  for (let i = 0; i < 4; i++) { await new Promise((resolve) => setTimeout(resolve, 20)); await db.idle(); }
}
const chats = (...list: Array<[string, number?]>) => {
  const more = list.map(([id, began = BEGAN]) => ({ id, chatRef: ref(id, began) }));
  conversations.value = [...conversations.peek().filter(({ id }) => !more.some((chat) => chat.id === id)), ...more] as never;
};

session.value = { kind: 'device', device: 'dev_1', chatRefs: true, secure: true, allowedMethods: ['ui.saveDraft'] } as unknown as NonNullable<typeof session.value>;
startDraftSaves();
startChatOutbox();
await db.idle();

test('a draft with a photo and a dictated piece stands in its field again, and only the old rows go', async () => {
  const photo = pick('1.1.1'), sound = piece('take_1', '1.1.1');
  db.data.set(slot('1.1.1'), draft('1.1.1', 'Half a thought', { attachments: [photo, sound] }));
  chats(['1.1.1']);
  await open();
  assert.equal(words('1.1.1'), 'Half a thought');
  assert.deepEqual(filesIn('1.1.1').map(({ name }) => name), ['1.1.1.png', 'take_1.wav']);
  const [picked, held] = filesIn('1.1.1');
  assert.ok(picked!.fileId.includes(encodeURIComponent(ref('1.1.1'))), 'the photo belongs to this chat now');
  assert.equal(await (db.data.get(picked!.fileId) as { blob: Blob }).blob.text(), 'photo');
  assert.equal(await (db.data.get(`held-dictation-v2:${AUTHOR}:${held!.fileId.slice('held/'.length)}`) as { blob: Blob }).blob.text(), 'sound');
  assert.deepEqual([slot('1.1.1'), photo.fileId, 'dictation:take_1'].filter(has), []);
});

test('the next page start adds nothing twice', async () => {
  const before = structuredClone(draftFor('1.1.1').peek());
  await open();
  assert.deepEqual(draftFor('1.1.1').peek(), before);
});

test('a waiting line of either shape is offered to take back, never sent', async () => {
  const photo = pick('1.1.2');
  db.data.set('chat:msg_new', line('msg_new', '1.1.2', 'With a photo', { attachments: [photo], draftRevisions: ['up_1'] }));
  db.data.set(slot('1.1.2'), draft('1.1.2', 'With a photo', { attachments: [photo], revision: 'up_1' }));
  db.data.set('chat:msg_old', {
    id: 'msg_old', conversationId: '1.1.3', at: WROTE, params: { conversationId: '1.1.3', body: 'Look at this', attachments: [], clientId: 'msg_old' },
    draft: { text: 'Look at this', secrets: [], level: 'normal' },
  });
  chats(['1.1.2'], ['1.1.3']);
  await open();
  for (const [id, chat] of [['msg_new', '1.1.2'], ['msg_old', '1.1.3']] as const) {
    const row = lineRow(id);
    assert.deepEqual([row?.chatRef, row?.review, row?.earlier, typeof row?.refused], [ref(chat), true, true, 'string'], id);
    assert.equal(has('chat:' + id), false);
    assert.equal(words(chat), '', 'the field waits for the person');
  }
  assert.equal(has(slot('1.1.2')), false, 'the sent draft is not a second copy');
  assert.equal(has(photo.fileId), false);

  route.value = { view: 'chat', id: '1.1.2' };
  const offer = toasts.peek().find((toast) => toast.action?.label === 'Restore draft');
  assert.equal(offer?.title, 'A message was not sent before the update.');
  offer!.action!.run();
  await db.idle();
  assert.equal(words('1.1.2'), 'With a photo');
  assert.deepEqual(filesIn('1.1.2').map(({ name }) => name), ['1.1.2.png']);
  route.value = { view: 'tasks' };
});

test('a line the chat already has is only cleared away', async () => {
  chats(['1.1.4']);
  messagesFor('1.1.4').value = [{ id: 'msg_there', conversationId: '1.1.4', body: 'Arrived', meta: {}, createdAt: WROTE }] as never;
  db.data.set('chat:msg_there', line('msg_there', '1.1.4', 'Arrived'));
  await open();
  assert.equal(has('chat:msg_there'), false);
  assert.equal(lineRow('msg_there'), undefined);
  assert.equal(words('1.1.4'), '');
});

test('a recording is offered by its chat, a dictated piece without a draft lies in its field', async () => {
  db.data.set('take:compose:1.1.5', { blob: new Blob(['spoken'], { type: 'audio/webm' }), mime: 'audio/webm', seconds: 3, at: WROTE });
  piece('take_2', '1.1.5');
  piece('take_nobody');
  chats(['1.1.5']);
  await open();
  assert.equal(await (db.data.get('take:' + recordKeyFor(AUTHOR, ref('1.1.5'))) as { blob: Blob }).blob.text(), 'spoken');
  assert.equal(has('take:compose:1.1.5'), false);
  assert.deepEqual(filesIn('1.1.5').map(({ name }) => name), ['take_2.wav']);
  assert.equal(has('dictation:take_nobody'), true, 'no chat is named: it stays');
});

test('a number that went to a later chat gives it nothing', async () => {
  const photo = pick('1.1.6');
  const old: Array<[string, unknown]> = [
    [slot('1.1.6'), draft('1.1.6', 'For the earlier chat', { attachments: [photo] })],
    ['chat:msg_6', line('msg_6', '1.1.6', 'Also for the earlier one')],
    ['take:compose:1.1.6', { blob: new Blob(['spoken']), mime: 'audio/webm', seconds: 3, at: WROTE }],
  ];
  for (const [key, value] of old) db.data.set(key, value);
  chats(['1.1.6', 5_000]);
  await open();
  assert.equal(words('1.1.6'), '');
  assert.equal(lineRow('msg_6'), undefined);
  assert.deepEqual([...old.map(([key]) => key), photo.fileId].filter((key) => !has(key)), []);
});

// The older chat got the number after the younger one had got its reference from it: both fit, and only one of them was here then.
test('of two chats that both fit neither gets it, until only one is left', async () => {
  const photo = pick('1.1.11');
  const old: Array<[string, unknown]> = [
    [slot('1.1.11'), draft('1.1.11', 'For one of the two', { attachments: [photo] })],
    ['chat:msg_11', line('msg_11', '1.1.11', 'Also for one of them')],
    ['take:compose:1.1.11', { blob: new Blob(['spoken']), mime: 'audio/webm', seconds: 3, at: WROTE }],
  ];
  for (const [key, value] of old) db.data.set(key, value);
  const younger = { id: '1.4.11', chatRef: ref('1.1.11', BEGAN + 500) }, before = conversations.peek();
  conversations.value = [...before, { id: '1.1.11', chatRef: ref('1.1.11') }, younger] as never;
  await open();
  assert.deepEqual([words('1.1.11'), words('1.4.11'), lineRow('msg_11')], ['', '', undefined]);
  assert.deepEqual([...old.map(([key]) => key), photo.fileId].filter((key) => !has(key)), []);

  conversations.value = [...before, younger] as never;
  for (let i = 0; i < 4; i++) { await new Promise((resolve) => setTimeout(resolve, 20)); await db.idle(); }
  assert.equal(words('1.4.11'), 'For one of the two');
  assert.equal(lineRow('msg_11')?.chatRef, younger.chatRef);
  assert.deepEqual([...old.map(([key]) => key), photo.fileId].filter(has), []);
});

test("another pairing's draft and its photo stay untouched", async () => {
  const photo = pick('1.1.7', 'device:dev_2'), key = slot('1.1.7', 'device:dev_2');
  db.data.set(key, draft('1.1.7', 'Not mine', { scope: 'device:dev_2', attachments: [photo] }));
  chats(['1.1.7']);
  await open();
  assert.equal(words('1.1.7'), '');
  assert.deepEqual([key, photo.fileId].filter(has), [key, photo.fileId]);
});

test('beside a new text the old one is added, and the row without a pairing gives way to the one with it', async () => {
  db.data.set('draft:1.1.8', draft('1.1.8', 'Oldest', { scope: undefined }));
  db.data.set(slot('1.1.8'), draft('1.1.8', 'Old words', { lost: ['plan.pdf'] }));
  chats(['1.1.8']);
  updateDraft('1.1.8', { text: 'New words' });
  await open();
  assert.match(words('1.1.8'), /^New words\n\nOld words$/);
  assert.match(draftFor('1.1.8').peek().notSent ?? '', /plan\.pdf/);
  assert.deepEqual(['draft:1.1.8', slot('1.1.8')].filter(has), []);
});

test('while the device has no room everything stays, and it comes back once there is some', async () => {
  const photo = pick('1.1.9');
  db.data.set(slot('1.1.9'), draft('1.1.9', 'No room', { attachments: [photo] }));
  db.data.set('chat:msg_9', line('msg_9', '1.1.9', 'No room either'));
  chats(['1.1.9']);
  db.full = true;
  await open();
  assert.deepEqual([slot('1.1.9'), photo.fileId, 'chat:msg_9'].filter((key) => !has(key)), []);
  db.full = false;
  await open();
  assert.equal(words('1.1.9'), 'No room');
  assert.ok(lineRow('msg_9'));
  assert.deepEqual([slot('1.1.9'), photo.fileId, 'chat:msg_9'].filter(has), []);
});

test('a chat that comes later gets its draft without a new start', async () => {
  db.data.set(slot('1.1.10'), draft('1.1.10', 'Waited for the list'));
  await open();
  assert.equal(has(slot('1.1.10')), true);
  chats(['1.1.10']);
  for (let i = 0; i < 4; i++) { await new Promise((resolve) => setTimeout(resolve, 20)); await db.idle(); }
  assert.equal(words('1.1.10'), 'Waited for the list');
});

test('nothing of all this was sent', () => {
  assert.deepEqual(calls.filter((method) => method === 'messages.send' || method.startsWith('files.')), []);
});
