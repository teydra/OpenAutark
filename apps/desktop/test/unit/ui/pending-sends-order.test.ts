// Round 62 A + E (research/2026-12-17-round62.md): a Send goes out whole and in the order it was made.
// A: a held recording whose local bytes are gone never goes out as a message without it – the text and the other files
//    come back with the name of the piece that could not be recovered.
// E: a second Send in the same chat does not overtake the first one while that one still reads its recording from storage.
// Owns: these assertions. Never: a real runtime (rpc.call, rpc.on and rpc.onOpen are fakes; page storage is a map).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ref, showChats } from './outbox-chats.ts';
import type { Message } from '../../../src/shared/model/chat.ts';

(globalThis as unknown as { indexedDB: unknown }).indexedDB = {}; // makes lib/outbox.ts build its page adapter, replaced by a map below
const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const { pageStorage } = await import('../../../src/ui/lib/outbox.ts');

const calls: Array<Record<string, unknown>> = [];
(rpc as unknown as { call: unknown }).call = async (method: string, params: Record<string, unknown>) => {
  if (method === 'files.uploadChunk') return { file: { id: 'f'.repeat(64), name: params.name, mime: 'audio/wav', size: 3 } };
  if (method !== 'messages.send') return { ok: true };
  calls.push(params);
  return { id: params.clientId, conversationId: params.conversationId, seq: calls.length, authorId: 'human', authorKind: 'human', kind: 'text',
    body: params.body, attachments: params.attachments ?? [], mentions: [], priority: 'normal', state: 'final', silent: false, meta: { chatRef: String(params.chatRef) }, createdAt: 1000 } as unknown as Message;
};
(rpc as unknown as { onOpen: unknown }).onOpen = () => () => undefined;
(rpc as unknown as { on: unknown }).on = () => () => undefined;

const disk = new Map<string, unknown>();
const slow = Promise.withResolvers<void>();
const page = pageStorage!;
Object.assign(page, {
  async get(key: string) { if (key === 'held-dictation-v2:owner:' + boundPiece('owner', ref('chE'), 'slow')) await slow.promise; return structuredClone(disk.get(key)); },
  async set(key: string, value: unknown) { disk.set(key, structuredClone(value)); },
  async remove(key: string) { disk.delete(key); },
  async values(prefix: string) { return [...disk].filter(([key]) => key.startsWith(prefix)).map(([, value]) => structuredClone(value)); },
});

const { draftFor, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const { sendDraft } = await import('../../../src/ui/chat/composer/send.ts');
const { startChatOutbox } = await import('../../../src/ui/chat/pending-sends.ts');
const { boundPiece, heldAttachment, takeStore } = await import('../../../src/ui/lib/take-store.ts');
const { negotiated, session } = await import('../../../src/ui/lib/session.ts');
negotiated.value = session.value = { kind: 'owner', chatRefs: true, capabilities: [], secure: true, allowedMethods: [] };
rpc.status.value = 'open';
await showChats('chA', 'chA2', 'chE', 'chF');
startChatOutbox();

const tick = () => new Promise((resolve) => setImmediate(resolve));
const send = (conversationId: string) => sendDraft({ conversationId, body: draftFor(conversationId).peek().text, level: 'normal', mentions: () => [] });
const sentIn = (conversationId: string) => calls.filter((call) => call.conversationId === conversationId);
const wav = () => new Blob(['abc'], { type: 'audio/wav' });
const chip = (id: string, key: string) => heldAttachment({ key: boundPiece('owner', ref(id), key), name: 'Note.wav', size: 3, at: 1, mime: 'audio/wav' });

test('A: a held recording whose bytes are gone stops the message – text and the other files come back, the lost piece is named', async () => {
  const kept = await takeStore.hold(wav(), 'Kept.wav', 'chA', undefined, ref('chA'));
  updateDraft('chA', { text: 'Follow these instructions', attachments: [chip('chA', 'missing'), heldAttachment(kept)] });
  assert.equal(await send('chA'), false);
  assert.equal(sentIn('chA').length, 0, 'nothing went to messages.send – not even the words alone');
  const field = draftFor('chA').peek();
  assert.equal(field.text, 'Follow these instructions');
  assert.deepEqual(field.attachments.map((file) => file.name), ['Kept.wav'], 'the readable piece is a chip in the field again');
  assert.match(field.notSent ?? '', /^Not sent: Note\.wav could not be recovered\./);
});

test('A: the same for a single missing piece – the field keeps the text and says which recording is lost', async () => {
  updateDraft('chA2', { text: 'only words left', attachments: [chip('chA2', 'gone')] });
  assert.equal(await send('chA2'), false);
  assert.equal(sentIn('chA2').length, 0);
  assert.equal(draftFor('chA2').peek().text, 'only words left');
  assert.deepEqual(draftFor('chA2').peek().attachments, []);
  assert.match(draftFor('chA2').peek().notSent ?? '', /Note\.wav could not be recovered/);
});

test('E: a second Send in the chat waits behind the first one that still reads its recording', async () => {
  disk.set('held-dictation-v2:owner:' + boundPiece('owner', ref('chE'), 'slow'), { owner: 'chE', chatRef: ref('chE'), key: boundPiece('owner', ref('chE'), 'slow'), name: 'Note.wav', size: 3, at: 1, blob: wav() });
  updateDraft('chE', { text: 'first', attachments: [chip('chE', 'slow')] });
  const first = send('chE');
  await tick();
  updateDraft('chE', { text: 'second' });
  const second = send('chE');
  await tick();
  assert.deepEqual(sentIn('chE').map((call) => call.body), [], 'the second does not go out before the first is kept');
  slow.resolve();
  await Promise.all([first, second]);
  assert.deepEqual(sentIn('chE').map((call) => call.body), ['first', 'second']);
});

test('E: a first Send whose recording cannot be read needs review – the second still goes, the first is back in the field', async () => {
  const gate = Promise.withResolvers<void>();
  const get = page.get.bind(page);
  page.get = async (key: string) => { if (key === 'held-dictation-v2:owner:' + boundPiece('owner', ref('chF'), 'late')) await gate.promise; return get(key); };
  updateDraft('chF', { text: 'first', attachments: [chip('chF', 'late')] }); // no piece 'late' on disk
  const first = send('chF');
  await tick();
  updateDraft('chF', { text: 'second' });
  const second = send('chF');
  await tick();
  assert.deepEqual(sentIn('chF').map((call) => call.body), []);
  gate.resolve();
  assert.equal(await first, false);
  assert.equal(await second, true);
  assert.deepEqual(sentIn('chF').map((call) => call.body), ['second']);
  assert.equal(draftFor('chF').peek().text, 'first');
  assert.match(draftFor('chF').peek().notSent ?? '', /Note\.wav could not be recovered/);
});
