// Both earlier shapes can name a number, never a chat. A snapshot of the person here does not fix that.
// Owns: these assertions. Never: a real runtime (rpc.call, rpc.on and rpc.onOpen are fakes; page storage is a map).

import { test } from 'node:test';
import assert from 'node:assert/strict';


(globalThis as unknown as { indexedDB: unknown }).indexedDB = {}; // makes lib/outbox.ts build its page adapter, replaced by a map below
const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const { pageStorage } = await import('../../../src/ui/lib/outbox.ts');

type Params = Record<string, unknown>;
const sent: Params[] = [];
const uploads: Params[] = [];
const openers: Array<() => void> = [];
(rpc as unknown as { call: unknown }).call = async (method: string, params: Params) => {
  if (method === 'files.upload' || method === 'files.uploadChunk') uploads.push(params);
  if (method === 'messages.send') sent.push(params);
  return { ok: true };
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
const { loadSession, session, sessionDisconnected } = await import('../../../src/ui/lib/session.ts');
const { conversations, messagesFor } = await import('../../../src/ui/lib/store.ts');

const person = (id: string) => ({ kind: 'person', chatRefs: true, secure: true, allowedMethods: [], person: { id } }) as unknown as NonNullable<typeof session.value>;
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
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
conversations.value = ['ch_old', 'ch_unsaved'].map((id) => ({ id, chatRef: 'new-' + id, members: [{ memberId: 'ag_eva', kind: 'agent' }] })) as never;
startChatOutbox();

test('after the update nobody sees the legacy rows, not even the person the offline copy names', async () => {
  await settle();
  assert.deepEqual(shown(), []);
  for (const id of ['per_b', 'per_a']) {
    session.value = person(id);
    await settle();
    assert.deepEqual(shown(), []);
    assert.deepEqual([sent, uploads], [[], []]);
  }
});

test('reconnects never send, upload or rewrite the lines, even once storage has space', async () => {
  for (const id of ['per_b', 'per_a', 'per_a']) {
    sessionDisconnected();
    await arrive(id);
    await open();
    assert.deepEqual([shown(), shown('ch_unsaved'), sent, uploads], [[], [], [], []]);
    const old = disk.get(`chat:${EARLIER.id}`) as typeof EARLIER;
    assert.deepEqual({ ...old, held: undefined }, { ...EARLIER, held: undefined });
    assert.equal(await old.held['held/take_1'].text(), 'sound');
    for (const line of [TODAY, UNSAVED]) assert.deepEqual(disk.get(`chat:${line.id}`), line);
    full = () => false;
  }
  rpc.status.value = 'closed';
});
