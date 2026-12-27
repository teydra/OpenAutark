// The phone updates with a waiting line, a refusal and their picked files and drafts. Reused numbers capture none of them.
// Owns: these assertions. Never: a real runtime (rpc.call, rpc.on and rpc.onOpen are fakes; page storage is a map).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Attachment } from '../../../src/shared/model/chat.ts';

(globalThis as unknown as { indexedDB: unknown }).indexedDB = {}; // makes lib/outbox.ts build its page adapter, replaced by a map below
const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const { pageStorage } = await import('../../../src/ui/lib/outbox.ts');

type Params = Record<string, unknown>;
const sent: Params[] = [];
const uploads: Params[] = [];
const saves: Params[] = [];
const openers: Array<() => void> = [];
(rpc as unknown as { call: unknown }).call = async (method: string, params: Params) => {
  if (method === 'files.upload' || method === 'files.uploadChunk') uploads.push(params);
  if (method === 'messages.send') sent.push(params);
  if (method === 'ui.saveDraft') saves.push(params);
  return { ok: true };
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
const { conversations, messagesFor } = await import('../../../src/ui/lib/store.ts');

const phone = () => ({ kind: 'device', device: 'dev_1', chatRefs: true, secure: true, allowedMethods: ['ui.saveDraft'] }) as unknown as NonNullable<typeof session.value>;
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
const original = structuredClone(disk);
startDraftSaves();
conversations.value = ['ch_waits', 'ch_refused'].map((id) => ({ id, chatRef: 'new-' + id, members: [{ memberId: 'ag_eva', kind: 'agent' }] })) as never;
startChatOutbox();

async function untouched(): Promise<void> {
  await settle();
  for (const id of ['ch_waits', 'ch_refused']) {
    assert.deepEqual(shown(id), []);
    assert.deepEqual(field(id), ['', []]);
  }
  assert.deepEqual([sent, uploads, saves], [[], [], []]);
  for (const [key, value] of original) {
    if (key === photo.fileId || key === other.fileId) assert.equal(await (disk.get(key) as { blob: Blob }).blob.text(), 'photo');
    else assert.deepEqual(disk.get(key), value);
  }
  assert.deepEqual([...disk.keys()], [...original.keys()]);
}

test('no pending line or refusal in either field offline; both sets of bytes and drafts remain', async () => {
  session.value = phone();
  await untouched();
});

test('no upload, draft save, revision cleanup or send when the same phone reconnects', async () => {
  rpc.status.value = 'open';
  await loadSession(async () => phone());
  for (const fn of openers) fn();
  await untouched();
  for (const fn of openers) fn();
  await untouched();
  rpc.status.value = 'closed';
});
