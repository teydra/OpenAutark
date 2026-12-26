// A reload with chat lines waiting (src/ui/chat/pending-sends.ts startChatOutbox, review of Schlank 26.11.2026) against a
// small in-memory IndexedDB: the lines the page before left show again as 'sending' in their chats' lists, go to the PC at the
// next connect under their own ids, oldest first, and leave the device's store. A line of an older version does not say who
// wrote it; when this device's copy is unreadable too (old-sends.ts), it stays in the store untouched, neither shown nor sent as
// anybody's (16.1.20). The draft save no PC answered (its
// emptying at Send went down with the link, composer/draft.ts startDraftSaves) is the field again and reaches the PC with the connect – so one tap cannot send the line a second time, and nothing compares saved
// drafts with waiting lines any more (Einfach-Runde 29.11.2026); any other draft stays.
// Owns: these assertions. Never: a real runtime or a real IndexedDB (rpc.call, rpc.on and rpc.onOpen are fakes).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { binding, draftSlot, lineSlot, ref, showChats } from './outbox-chats.ts';
import { batch } from '@preact/signals';
import type { Attachment, Message } from '../../../src/shared/model/chat.ts';

type Callback = (() => void) | undefined;
interface Request { result?: unknown; onsuccess?: Callback; onerror?: Callback; onupgradeneeded?: Callback }
const data = new Map<string, unknown>();
const later = (fn: () => void) => setTimeout(fn, 0);

function objectStore(track: { pending: number; done: () => void }) {
  return {
    get(key: string) { const req: Request = {}; later(() => { req.result = data.get(key); req.onsuccess?.(); }); return req; },
    put(value: unknown, key: string) { data.set(key, value); },
    delete(key: string) { data.delete(key); },
    openCursor(range: { lower: string; upper: string }) {
      const req: Request = {};
      const keys = [...data.keys()].filter((key) => key >= range.lower && key <= range.upper).sort();
      let index = 0;
      track.pending++;
      const step = () => later(() => {
        const key = keys[index++];
        if (key === undefined) { req.result = null; req.onsuccess?.(); track.pending--; track.done(); return; }
        req.result = { value: data.get(key), delete: () => data.delete(key), continue: step };
        req.onsuccess?.();
      });
      step();
      return req;
    },
  };
}

Object.assign(globalThis, {
  IDBKeyRange: { bound: (lower: string, upper: string) => ({ lower, upper }) },
  indexedDB: {
    open() {
      const req: Request = {};
      const db = {
        createObjectStore() {},
        close() {},
        transaction() {
          const tx: { oncomplete?: Callback; objectStore?: unknown } = {};
          const track = { pending: 0, done: () => later(() => { if (track.pending === 0) tx.oncomplete?.(); }) };
          tx.objectStore = () => objectStore(track);
          track.done();
          return tx;
        },
      };
      later(() => { req.result = db; req.onsuccess?.(); });
      return req;
    },
  },
});

/** A line as an older page kept it (params for the PC and a copy of the draft): nothing in it says whose words they are. */
const kept = (id: string, conversationId: string, at: number, text: string) =>
  ({ id, conversationId, at, params: { conversationId, body: text, mentions: [], priority: 'normal', clientId: id }, draft: { text, level: 'normal' } });
/** A line as the page keeps it now: the sent Draft with its author and chat, its id, time and what goes out. */
const entry = (id: string, conversationId: string, at: number, text: string) =>
  ({ id, ...binding(conversationId), conversationId, at, text, attachments: [], level: 'normal', body: text, mentions: [], as: 'normal' });
const OLD = 'chat:msg_0000000000older00';
data.set(OLD, kept('msg_0000000000older00', 'ch_old', 0, 'from an older version'));
data.set(lineSlot('ch_stale', 'msg_0000000001reload01'), entry('msg_0000000001reload01', 'ch_stale', 1, 'hello world'));
// The previous page sent this file offline. Only its chip is in the line; no in-memory picker survives.
const localId = 'picked/owner/ref/' + encodeURIComponent(ref('ch_other')) + '/up_0000000002reload02';
const chip = { fileId: localId, name: 'note.txt', mime: 'text/plain', size: 5 };
data.set(localId, { scope: 'owner', conversationId: 'ch_other', chatRef: ref('ch_other'), name: chip.name, blob: new Blob(['hello'], { type: chip.mime }) });
data.set(lineSlot('ch_other', 'msg_0000000002reload02'), { ...entry('msg_0000000002reload02', 'ch_other', 2, 'second line'), attachments: [chip] });
// The saved draft of ch_stale that no PC answered yet: the field emptied by the Send of the first line.
data.set(draftSlot('ch_stale'), { conversationId: 'ch_stale', chatRef: ref('ch_stale'), rev: 'page/1', at: 1, text: '', attachments: [] });
data.set('offline', { not: 'a line' });

const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const sent: Array<Record<string, unknown>> = [];
const uploads: Array<Record<string, unknown>> = [];
const acceptLine = Promise.withResolvers<void>();
const saves: Array<Record<string, unknown>> = [];
const openers: Array<() => void> = [];
(rpc as unknown as { call: unknown }).call = async (method: string, params: Record<string, unknown>) => {
  if (method === 'ui.saveDraft') saves.push(params);
  if (method === 'files.uploadChunk') {
    uploads.push(params);
    return { file: { id: 'file_on_pc', name: params.name, mime: params.mime, size: 5 } };
  }
  if (method !== 'messages.send') return { ok: true };
  sent.push(params);
  if (params.conversationId === 'ch_other') await acceptLine.promise;
  return {
    id: String(params.clientId), conversationId: String(params.conversationId), seq: sent.length, authorId: 'human', authorKind: 'human', kind: 'text', body: String(params.body),
    attachments: (params.attachments as Attachment[] | undefined) ?? [], mentions: [], priority: 'normal', state: 'final', silent: false, meta: { chatRef: String(params.chatRef) }, createdAt: 1000,
  } satisfies Message;
};
(rpc as unknown as { onOpen: unknown }).onOpen = (fn: () => void) => { openers.push(fn); return () => undefined; };
(rpc as unknown as { on: unknown }).on = () => () => undefined;
const { loadSession, session } = await import('../../../src/ui/lib/session.ts');
const connect = () => loadSession(async () => ({ kind: 'owner', chatRefs: true, secure: true, allowedMethods: [] }));
session.value = { kind: 'owner', chatRefs: true, secure: true, allowedMethods: [] };
const { draftFor, seedDrafts } = await import('../../../src/ui/chat/composer/draft.ts');
const { startChatOutbox } = await import('../../../src/ui/chat/pending-sends.ts');
const { localFileBlob } = await import('../../../src/ui/lib/local-file-store.ts');
const { cachedAt, loaded, messagesFor } = await import('../../../src/ui/lib/store.ts');

await showChats('ch_old', 'ch_stale', 'ch_other');
const until = async (done: () => boolean) => { for (let i = 0; i < 200 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5)); assert.ok(done(), 'in time'); };
const shown = (conversationId: string) => messagesFor(conversationId).peek().map((message) => [message.id, message.body, message.state, message.meta.pending]);

test('a reload: the waiting lines show again as sending in their chats\' lists, the unanswered draft save is the field again (no comparing with the line), and the lines reach the PC once', async () => {
  // This device's copy of the saved drafts (pwa/device-copy.ts) still holds the line's earlier state, and another chat's own draft.
  const draftRefs = { ch_stale: ref('ch_stale'), ch_other: ref('ch_other') };
  batch(() => { seedDrafts({ draftScope: 'owner', draftRefs, drafts: { ch_stale: 'hello wor', ch_other: 'a new thought' } }); cachedAt.value = 5; loaded.value = true; });
  startChatOutbox();
  await until(() => messagesFor('ch_stale').peek().length === 1 && messagesFor('ch_other').peek().length === 1);
  assert.deepEqual(shown('ch_stale'), [['msg_0000000001reload01', 'hello world', 'sending', undefined]]);
  assert.deepEqual(shown('ch_other'), [['msg_0000000002reload02', 'second line', 'sending', undefined]]);
  assert.deepEqual(messagesFor('ch_other').peek()[0]?.attachments, [chip], 'the file shows before the PC is back');
  assert.equal(await (await localFileBlob(localId))?.text(), 'hello', 'the file can be read offline after a restart');
  assert.equal(uploads.length, 0, 'no upload offline');
  assert.equal(sent.length, 0, 'no PC yet');
  await until(() => draftFor('ch_stale').peek().text === '');
  assert.equal(draftFor('ch_other').peek().text, 'a new thought', 'a draft of its own stays');

  // The PC answers: its saved draft is still the old one – the emptying never reached it – and the entry says it again, then the lines go.
  rpc.status.value = 'open';
  await connect();
  batch(() => { seedDrafts({ draftRefs, drafts: { ch_stale: 'hello wor', ch_other: 'a new thought' } }); cachedAt.value = null; });
  for (const fn of openers) fn();
  await until(() => sent.length === 2);
  assert.match(String(uploads[0]?.uploadId), /^up_/);
  assert.deepEqual(uploads, [{ uploadId: uploads[0]?.uploadId, index: 0, final: true, conversationId: 'ch_other', chatRef: ref('ch_other'), name: 'note.txt', mime: 'text/plain', dataBase64: 'aGVsbG8=' }]);
  assert.deepEqual((sent[1]?.attachments as Attachment[] | undefined)?.map((file) => file.fileId), ['file_on_pc']);
  assert.equal(await (await localFileBlob(localId))?.text(), 'hello', 'keep the bytes until the PC accepts the line');
  assert.ok(data.has(lineSlot('ch_other', 'msg_0000000002reload02')));
  acceptLine.resolve();
  assert.deepEqual(saves.filter((save) => save.conversationId === 'ch_stale').at(-1), { conversationId: 'ch_stale', chatRef: ref('ch_stale'), text: '', attachments: [] }, 'emptied on the PC too');
  assert.equal(saves.some((save) => save.conversationId === 'ch_other'), false);
  assert.deepEqual(sent.map((params) => [params.clientId, params.body]), [['msg_0000000001reload01', 'hello world'], ['msg_0000000002reload02', 'second line']]);
  await until(() => messagesFor('ch_stale').peek().every((message) => message.state === 'final') && messagesFor('ch_other').peek().every((message) => message.state === 'final'));
  await until(() => ![...data.keys()].some((key) => key.startsWith('chat-v2:') || key.startsWith('draft-row-v2:')));
  assert.deepEqual(data.get(OLD), kept('msg_0000000000older00', 'ch_old', 0, 'from an older version'), 'a line nobody can be named for stays recoverable, byte for byte');
  assert.deepEqual(shown('ch_old'), [], 'and nobody sees it as theirs');
  assert.deepEqual(messagesFor('ch_stale').peek().map((message) => message.id), ['msg_0000000001reload01'], 'the PC\'s row took the line\'s place: one line');
  await until(() => !data.has(localId));
  assert.deepEqual(shown('ch_other'), [['msg_0000000002reload02', 'second line', 'final', undefined]]);
  assert.equal(messagesFor('ch_other').peek()[0]?.attachments[0]?.fileId, 'file_on_pc');
  assert.equal(sent.length, 2, 'one send per line');
  assert.equal(draftFor('ch_stale').peek().text, '');
  assert.equal(draftFor('ch_other').peek().text, 'a new thought');
  rpc.status.value = 'closed';
});
