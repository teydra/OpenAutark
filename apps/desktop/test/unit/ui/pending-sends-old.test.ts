// 16.1.20 – the phone updates while messages wait (src/ui/chat/pending-sends.ts with old-sends.ts): what the version before kept
// names no author. At page start, without a connection, each line stands in its chat again for the person that version's snapshot
// names, in either old shape; nobody else at the page sees or sends it; it goes once when its author is connected, with the text,
// files and recording it was kept with. A line whose write failed stays on the disk as it was and holds up no other.
// Owns: these assertions. Never: a real runtime (rpc.call, rpc.on and rpc.onOpen are fakes; page storage is a map).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Message } from '../../../src/shared/model/chat.ts';

(globalThis as unknown as { indexedDB: unknown }).indexedDB = {}; // makes lib/outbox.ts build its page adapter, replaced by a map below
const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const { pageStorage } = await import('../../../src/ui/lib/outbox.ts');

type Params = Record<string, unknown>;
const sent: Params[] = [];
const uploads: Params[] = [];
const openers: Array<() => void> = [];
const UPLOADED = 'f'.repeat(64);
(rpc as unknown as { call: unknown }).call = async (method: string, params: Params) => {
  if (method === 'files.uploadChunk') { uploads.push(params); return { received: 5, file: { id: UPLOADED, name: params.name, mime: params.mime, size: 5, createdAt: 1 } }; }
  if (method !== 'messages.send') return { ok: true };
  sent.push(JSON.parse(JSON.stringify(params))); // as it goes over the link: a field that is undefined is none
  return {
    id: params.clientId, conversationId: params.conversationId, seq: sent.length, authorId: 'human', authorKind: 'human', kind: 'text',
    body: params.body, attachments: params.attachments ?? [], mentions: [], priority: 'normal', state: 'final', silent: false, meta: {}, createdAt: 1000,
  } as unknown as Message;
};
(rpc as unknown as { onOpen: unknown }).onOpen = (fn: () => void) => { openers.push(fn); return () => undefined; };
(rpc as unknown as { on: unknown }).on = () => () => undefined;

const disk = new Map<string, unknown>();
let full: (key: string) => boolean = () => false;
Object.assign(pageStorage!, {
  async get(key: string) { return structuredClone(disk.get(key)); },
  async set(key: string, value: unknown) { if (full(key)) throw new Error('Storage full'); disk.set(key, structuredClone(value)); },
  async remove(key: string) { disk.delete(key); },
  async values(prefix: string) { return [...disk].filter(([key]) => key.startsWith(prefix)).map(([, value]) => structuredClone(value)); },
});

const { startChatOutbox } = await import('../../../src/ui/chat/pending-sends.ts');
const { claimOldLines } = await import('../../../src/ui/chat/old-sends.ts');
const { loadSession, session, sessionDisconnected } = await import('../../../src/ui/lib/session.ts');
const { messagesFor } = await import('../../../src/ui/lib/store.ts');

const person = (id: string) => ({ kind: 'person', secure: true, allowedMethods: [], person: { id } }) as unknown as NonNullable<typeof session.value>;
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const until = async (done: () => boolean) => { for (let i = 0; i < 200 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5)); assert.ok(done(), 'in time'); };
const open = async () => { rpc.status.value = 'open'; for (const fn of openers) fn(); await settle(); };
const arrive = async (id: string) => { rpc.status.value = 'open'; await loadSession(async () => person(id)); await settle(); };
const shown = (chat = 'ch_old') => messagesFor(chat).peek().map((message) => [message.body, message.state]);

const plan = { fileId: 'a'.repeat(64), name: 'plan.pdf', mime: 'application/pdf', size: 3 };
const chip = { fileId: 'held/take_1', name: 'Dictation.wav', mime: 'audio/wav', size: 5 };
const EARLIER = {
  id: 'msg_0000000000older01', conversationId: 'ch_old', at: 1,
  params: { conversationId: 'ch_old', body: 'the older shape', attachments: [chip, plan], secrets: ['sec_1'], mentions: ['ag_1'], priority: 'important', clientId: 'msg_0000000000older01', replyTo: 'msg_before' },
  draft: { text: 'the older shape', level: 'important', secrets: ['sec_1'], replyTo: 'msg_before' },
  held: { 'held/take_1': new Blob(['sound'], { type: 'audio/wav' }) },
};
const line = (id: string, chat: string, at: number, words: string) => ({ id, conversationId: chat, at, text: words, attachments: [], level: 'normal', body: words, mentions: [], as: 'silent' });
const TODAY = line('msg_0000000000older02', 'ch_old', 2, 'the newer shape');
const UNSAVED = line('msg_0000000000older03', 'ch_unsaved', 3, 'no room to write');
for (const old of [EARLIER, TODAY, UNSAVED]) disk.set(`chat:${old.id}`, structuredClone(old));
disk.set('offline', { v: 4, session: person('per_a') });
full = (key) => key === `chat:${UNSAVED.id}`;
session.value = null; // main.tsx starts the outbox before this device's copy has said who was here
startChatOutbox();

test('after the update, without a connection: both old shapes show for the person they are of, and for nobody else', async () => {
  await settle();
  assert.deepEqual(shown(), [], 'nobody known at the page yet');
  session.value = person('per_b');
  await settle();
  assert.deepEqual(shown(), []);
  session.value = person('per_a');
  await settle();
  assert.deepEqual(shown(), [['the older shape', 'sending'], ['the newer shape', 'sending']]);
  assert.deepEqual([sent, uploads], [[], []]);
});

test('another person connects: they neither see nor send the lines', async () => {
  await arrive('per_b');
  await open();
  assert.deepEqual([shown(), sent, uploads], [[], [], []]);
  assert.ok(disk.has(`chat:${EARLIER.id}`) && disk.has(`chat:${TODAY.id}`), 'they wait for their author');
});

test('their author connects: each goes once, oldest first, with everything it was kept with', async () => {
  sessionDisconnected();
  await arrive('per_a');
  await until(() => !disk.has(`chat:${EARLIER.id}`) && !disk.has(`chat:${TODAY.id}`));
  await open(); // a reconnect repeats nothing
  await arrive('per_a');
  assert.deepEqual(uploads.map((params) => [params.name, params.conversationId, Buffer.from(String(params.dataBase64), 'base64').toString()]), [['Dictation.wav', 'ch_old', 'sound']]);
  assert.deepEqual(sent, [
    {
      conversationId: 'ch_old', body: 'the older shape', attachments: [{ ...chip, fileId: UPLOADED }, plan], secrets: ['sec_1'], mentions: ['ag_1'],
      priority: 'important', clientId: EARLIER.id, replyTo: 'msg_before',
    },
    { conversationId: 'ch_old', body: 'the newer shape', mentions: [], priority: 'normal', silent: true, clientId: TODAY.id },
  ]);
  assert.deepEqual(shown(), [['the older shape', 'final'], ['the newer shape', 'final']]);
});

test('a line whose write failed is still on the disk as it was, and the next start names its author', async () => {
  assert.deepEqual(disk.get(`chat:${UNSAVED.id}`), UNSAVED);
  assert.deepEqual(shown('ch_unsaved'), []);
  full = () => false;
  await claimOldLines(pageStorage!);
  assert.deepEqual(disk.get(`chat:${UNSAVED.id}`), { ...UNSAVED, recordKey: 'composer:person:per_a:ch_unsaved' });
  rpc.status.value = 'closed';
});
