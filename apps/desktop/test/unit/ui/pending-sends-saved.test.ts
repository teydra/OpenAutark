// Round 62 C + B (research/2026-12-17-round62.md): the saved copy of a Send survives until a PC or a stored line has the message.
// C: a failed write of the outgoing chat entry keeps the held recording and the saved draft; the line still goes from memory;
//    once the write works (or a PC has the line) the piece is dropped and the draft is emptied.
// B: a refused message is back in the field with its draft already saved – no 600 ms wait, no empty saved draft.
// Owns: these assertions. Never: a real runtime (rpc.call, rpc.on and rpc.onOpen are fakes; page storage is a map).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { binding, ref, showChats } from './outbox-chats.ts';
import type { Message } from '../../../src/shared/model/chat.ts';

(globalThis as unknown as { indexedDB: unknown }).indexedDB = {}; // makes lib/outbox.ts build its page adapter, replaced by a map below
const { rpc, RpcError } = await import('../../../src/ui/lib/rpc.ts');
const { pageStorage } = await import('../../../src/ui/lib/outbox.ts');

const calls: Array<Record<string, unknown>> = [];
const saved = new Map<string, string>();
let answer: 'echo' | 'refuse' | 'down' = 'echo';
(rpc as unknown as { call: unknown }).call = async (method: string, params: Record<string, unknown>) => {
  if (method === 'ui.saveDraft') { saved.set(params.conversationId as string, params.text as string); return { ok: true }; }
  if (method === 'files.uploadChunk') return { file: { id: 'f'.repeat(64), name: params.name, mime: 'audio/wav', size: 3 } };
  if (method !== 'messages.send') return { ok: true };
  calls.push(params);
  if (answer === 'refuse') throw new RpcError({ code: 'bad_request', message: 'Try another file.' });
  if (answer === 'down') throw new RpcError({ code: 'unavailable', message: 'Disconnected' });
  return { id: params.clientId, conversationId: params.conversationId, seq: calls.length, authorId: 'human', authorKind: 'human', kind: 'text',
    body: params.body, attachments: params.attachments ?? [], mentions: [], priority: 'normal', state: 'final', silent: false, meta: { chatRef: String(params.chatRef) }, createdAt: 1000 } as unknown as Message;
};
(rpc as unknown as { onOpen: unknown }).onOpen = () => () => undefined;
(rpc as unknown as { on: unknown }).on = () => () => undefined;

const disk = new Map<string, unknown>();
let full = false;
Object.assign(pageStorage!, {
  async get(key: string) { return structuredClone(disk.get(key)); },
  async set(key: string, value: unknown) { if (full && key.startsWith('chat-v2:')) throw new Error('Storage full'); disk.set(key, structuredClone(value)); },
  async remove(key: string) { disk.delete(key); },
  async values(prefix: string) { return [...disk].filter(([key]) => key.startsWith(prefix)).map(([, value]) => structuredClone(value)); },
});

const { draftFor, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const { sendDraft } = await import('../../../src/ui/chat/composer/send.ts');
const { startChatOutbox } = await import('../../../src/ui/chat/pending-sends.ts');
const { heldAttachment, takeStore } = await import('../../../src/ui/lib/take-store.ts');
const { loadSession } = await import('../../../src/ui/lib/session.ts');
rpc.status.value = 'open';
await loadSession(async () => ({ kind: 'owner', chatRefs: true, secure: true, allowedMethods: [] }));
await showChats('chC', 'chC2', 'chC3', 'chB', 'chB2');
startChatOutbox();

const tick = () => new Promise((resolve) => setTimeout(resolve, 20));
const send = (conversationId: string) => sendDraft({ conversationId, body: draftFor(conversationId).peek().text, level: 'normal', mentions: () => [] });
const wav = () => new Blob(['abc'], { type: 'audio/wav' });
const sentIn = (conversationId: string) => calls.filter((call) => call.conversationId === conversationId);

test('C: a failed write of the chat entry keeps the recording and the saved draft; the line still goes from memory', async () => {
  const piece = await takeStore.hold(wav(), 'Note.wav', 'chC', undefined, ref('chC'));
  updateDraft('chC', { text: 'use this note', attachments: [heldAttachment(piece)] });
  full = true; answer = 'down';
  assert.equal(await send('chC'), false);
  await tick();
  assert.ok(disk.has(`held-dictation-v2:owner:${piece.key}`), 'the only saved copy of the recording is still in storage');
  assert.notEqual(saved.get('chC'), '', 'the PC draft was not emptied');
  assert.equal(draftFor('chC').peek().text, '', 'the field is free for the next message');
  full = false; answer = 'echo';
  await (await import('../../../src/ui/chat/pending-sends.ts')).queueLine({ id: 'msg_probe', ...binding('chC'), conversationId: 'chC', at: Date.now(), text: 'x', attachments: [], level: 'normal', body: 'x', mentions: [], as: 'normal' });
  await tick();
  assert.equal(sentIn('chC').length >= 2, true, 'the first line went again with the round that followed');
  assert.equal(disk.has(`held-dictation-v2:owner:${piece.key}`), false, 'a PC has the message: the piece is dropped');
  assert.equal(saved.get('chC'), '', 'and the saved draft is emptied');
});

test('C: a write that works later also lets go of the piece and the draft', async () => {
  const piece = await takeStore.hold(wav(), 'Late.wav', 'chC2', undefined, ref('chC2'));
  updateDraft('chC2', { text: 'later', attachments: [heldAttachment(piece)] });
  full = true; answer = 'down';
  await send('chC2');
  await tick();
  assert.ok(disk.has(`held-dictation-v2:owner:${piece.key}`));
  full = false; // the next round writes the entry, then the PC takes it
  answer = 'echo';
  await (await import('../../../src/ui/chat/pending-sends.ts')).queueLine({ id: 'msg_probe2', ...binding('chC3'), conversationId: 'chC3', at: Date.now(), text: 'y', attachments: [], level: 'normal', body: 'y', mentions: [], as: 'normal' });
  await tick();
  assert.equal(disk.has(`held-dictation-v2:owner:${piece.key}`), false);
  assert.equal(saved.get('chC2'), '');
});

test('B: a refused message is back in the field with its draft saved at once', async () => {
  updateDraft('chB', { text: 'recover me' });
  answer = 'refuse';
  assert.equal(await send('chB'), false);
  await tick();
  assert.equal(draftFor('chB').peek().text, 'recover me');
  assert.equal(saved.get('chB'), 'recover me', 'the PC holds the draft (not the empty one the Send left)');
  assert.equal([...disk.keys()].some((key) => key.startsWith('chat-v2:') && (disk.get(key) as { conversationId: string }).conversationId === 'chB'), false, 'and the refused line is not retried');
  answer = 'echo';
});

test('B: a refused message with newer text in the field – both are in the saved draft at once', async () => {
  updateDraft('chB2', { text: 'first try' });
  answer = 'refuse';
  const pending = send('chB2');
  updateDraft('chB2', { text: 'newer words' });
  assert.equal(await pending, false);
  await tick();
  assert.equal(draftFor('chB2').peek().text, 'newer words\n\nfirst try');
  assert.equal(saved.get('chB2'), 'newer words\n\nfirst try');
  answer = 'echo';
});
