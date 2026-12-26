// 16.1.20 – the phone updates while a message with a picked file waits (src/ui/chat/pending-sends.ts, old-sends.ts, composer/draft.ts):
// the version before kept the line without its author, the file's bytes under this device's session, and, when its page ended just
// after the Send, the draft that line came from. After the update, offline: the line stands in its chat once and its field is empty; a
// refused one is the field again, with its file. Connected: the waiting one goes once with the file's bytes, the refused one stays
// a draft with its file, and the PC gets a copy of it as of every draft.
// Owns: these assertions. Never: a real runtime (rpc.call, rpc.on and rpc.onOpen are fakes; page storage is a map).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Attachment, Message } from '../../../src/shared/model/chat.ts';

(globalThis as unknown as { indexedDB: unknown }).indexedDB = {}; // makes lib/outbox.ts build its page adapter, replaced by a map below
const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const { pageStorage } = await import('../../../src/ui/lib/outbox.ts');

type Params = Record<string, unknown>;
const sent: Params[] = [];
const uploads: Params[] = [];
const saves: Params[] = [];
const openers: Array<() => void> = [];
const UPLOADED = 'e'.repeat(64);
(rpc as unknown as { call: unknown }).call = async (method: string, params: Params) => {
  if (method === 'files.upload') { uploads.push(params); return { id: UPLOADED, name: params.name, mime: params.mime, size: 5, createdAt: 1 }; }
  if (method === 'ui.saveDraft') saves.push(JSON.parse(JSON.stringify(params)));
  if (method !== 'messages.send') return { ok: true };
  sent.push(JSON.parse(JSON.stringify(params)));
  return {
    id: params.clientId, conversationId: params.conversationId, seq: sent.length, authorId: 'human', authorKind: 'human', kind: 'text',
    body: params.body, attachments: params.attachments ?? [], mentions: [], priority: 'normal', state: 'final', silent: false, meta: {}, createdAt: 1000,
  } as unknown as Message;
};
(rpc as unknown as { onOpen: unknown }).onOpen = (fn: () => void) => { openers.push(fn); return () => undefined; };
(rpc as unknown as { on: unknown }).on = () => () => undefined;

const disk = new Map<string, unknown>();
Object.assign(pageStorage!, {
  async get(key: string) { return structuredClone(disk.get(key)); },
  async set(key: string, value: unknown) { disk.set(key, structuredClone(value)); },
  async remove(key: string) { disk.delete(key); },
  async values(prefix: string) { return [...disk].filter(([key]) => key.startsWith(prefix)).map(([, value]) => structuredClone(value)); },
});

const { startChatOutbox } = await import('../../../src/ui/chat/pending-sends.ts');
const { draftFor, startDraftSaves } = await import('../../../src/ui/chat/composer/draft.ts');
const { loadSession, session } = await import('../../../src/ui/lib/session.ts');
const { messagesFor } = await import('../../../src/ui/lib/store.ts');

const phone = () => ({ kind: 'device', device: 'dev_1', secure: true, allowedMethods: ['ui.saveDraft'] }) as unknown as NonNullable<typeof session.value>;
const until = async (done: () => boolean, what: string) => { for (let i = 0; i < 200 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5)); assert.ok(done(), what); };
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const shown = (chat: string) => messagesFor(chat).peek().map((message) => [message.body, message.state]);
const field = (chat: string) => { const { text, attachments } = draftFor(chat).peek(); return [text, attachments.map((file) => file.fileId)]; };

const SCOPE = 'device:dev_1';
const slot = (chat: string) => `draft:${encodeURIComponent(SCOPE)}/${chat}`;
/** What that version left of one Send with a picked file: the bytes, the draft and the line that took it over. */
function left(id: string, chat: string, words: string, more: object = {}): Attachment {
  const file = { fileId: `picked/${encodeURIComponent(SCOPE)}/up_${chat}`, name: `${chat}.png`, mime: 'image/png', size: 5 };
  const draft = { text: words, attachments: [file], level: 'normal' };
  disk.set(file.fileId, { blob: new Blob(['photo'], { type: file.mime }), name: file.name, conversationId: chat, scope: SCOPE });
  disk.set(slot(chat), { ...draft, conversationId: chat, scope: SCOPE, revision: `up_draft_${chat}`, at: 1 });
  disk.set(`chat:${id}`, { ...draft, id, conversationId: chat, at: 1, body: words, mentions: [], as: 'normal', draftRevisions: [`up_draft_${chat}`], ...more });
  return file;
}
const WAITS = 'msg_0000000000picks01', REFUSED = 'msg_0000000000picks02';
const photo = left(WAITS, 'ch_waits', 'with a photo');
const other = left(REFUSED, 'ch_refused', 'too much at once', { refused: 'The PC did not take it' });
disk.set('offline', { v: 4, session: phone() });
rpc.status.value = 'closed';
session.value = null; // main.tsx starts both before this device's copy has said who was here
startDraftSaves();
startChatOutbox();

test('after the update, without a connection: the line waits in its chat, its field is empty; a refused one is the field again', async () => {
  session.value = phone();
  await until(() => shown('ch_waits').length > 0 && field('ch_refused')[0] !== '', 'the kept lines are read');
  await settle();
  assert.deepEqual([shown('ch_waits'), field('ch_waits')], [[['with a photo', 'sending']], ['', []]]);
  assert.deepEqual([shown('ch_refused'), field('ch_refused')], [[], ['too much at once', [other.fileId]]]);
  assert.ok(disk.has(photo.fileId) && disk.has(other.fileId), 'both files are still here');
  assert.deepEqual([sent, uploads], [[], []]);
});

test('connected: the waiting one goes once, with the file’s bytes; the refused one stays a draft with its file', async () => {
  rpc.status.value = 'open';
  await loadSession(async () => phone());
  for (const fn of openers) fn();
  await until(() => !disk.has(`chat:${WAITS}`), 'the PC has it');
  await until(() => saves.some((params) => params.conversationId === 'ch_refused'), 'and a copy of the draft');
  for (const fn of openers) fn(); // a reconnect repeats nothing
  await settle();
  assert.deepEqual(uploads.map((params) => [params.name, Buffer.from(String(params.dataBase64), 'base64').toString()]).sort(), [['ch_refused.png', 'photo'], ['ch_waits.png', 'photo']], 'each file once');
  assert.deepEqual(sent.map((params) => [params.clientId, params.body, params.attachments]), [[WAITS, 'with a photo', [{ ...photo, fileId: UPLOADED }]]]);
  assert.deepEqual([shown('ch_waits'), field('ch_waits')], [[['with a photo', 'final']], ['', []]]);
  assert.deepEqual(field('ch_refused'), ['too much at once', [other.fileId]]);
  assert.deepEqual(saves.filter((params) => params.conversationId === 'ch_refused').map((params) => [params.text, params.attachments]), [['too much at once', [{ ...other, fileId: UPLOADED }]]]);
  assert.deepEqual([disk.has(photo.fileId), disk.has(other.fileId), disk.has(`chat:${REFUSED}`)], [false, true, false]);
  const kept = disk.get(slot('ch_refused')) as { text: string; attachments: Attachment[] };
  assert.deepEqual([kept.text, kept.attachments], ['too much at once', [other]]);
  rpc.status.value = 'closed';
});
