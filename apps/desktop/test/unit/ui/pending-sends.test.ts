// The page's chat outbox (src/ui/chat/pending-sends.ts, composer/send.ts; owner 24.11.2026 task_ec8e4ztn and Schlank
// 26.11.2026 "sending from the phone does not work well"): a sent line stands in its chat at once, before messages.send
// answers, under a message id the page made; the stored message (that id) takes its place once, whether its event
// comes before or after the answer; a line no PC answered waits and goes again with the same id at the next connect,
// oldest first; only a refusal gives its text back to the field (beside newer text); a held dictation piece goes into
// the line and is uploaded before it.
// Owns: these assertions. Never: a real runtime (rpc.call, rpc.on and rpc.onOpen are fakes).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Message } from '../../../src/shared/model/chat.ts';
import { RpcError, rpc } from '../../../src/ui/lib/rpc.ts';

const calls: Array<Record<string, unknown>> = [];
let answer: (params: Record<string, unknown>) => Promise<unknown> = async () => ({});
const openers: Array<() => void> = [];
const created: Array<(message: Message) => void> = [];
(rpc as unknown as { call: unknown }).call = async (method: string, params: Record<string, unknown>) => {
  if (method === 'files.upload') return { id: 'f'.repeat(64), name: params.name, mime: 'audio/wav', size: 3 };
  if (method !== 'messages.send') return { ok: true };
  calls.push(params);
  return answer(params);
};
(rpc as unknown as { onOpen: unknown }).onOpen = (fn: () => void) => { openers.push(fn); return () => undefined; };
(rpc as unknown as { on: unknown }).on = (event: string, fn: (message: Message) => void) => { if (event === 'message.created') created.push(fn); return () => undefined; };
const { draftFor, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const { sendDraft } = await import('../../../src/ui/chat/composer/send.ts');
const { addPending, pendingSends, startChatOutbox, unsentLines } = await import('../../../src/ui/chat/pending-sends.ts');
const { heldAttachment, takeStore } = await import('../../../src/ui/lib/take-store.ts');
const { messagesFor, putMessage } = await import('../../../src/ui/lib/store.ts');
const { session } = await import('../../../src/ui/lib/session.ts');
session.value = { kind: 'owner', capabilities: [], secure: true, allowedMethods: [] };
startChatOutbox();

const lost = () => new RpcError({ code: 'unavailable', message: 'Connection to the runtime was lost.' });
const reconnect = async () => { for (const fn of openers) fn(); await new Promise((resolve) => setTimeout(resolve, 0)); };

function stored(conversationId: string, id: string, body: string, extra: Partial<Message> = {}): Message {
  return {
    id, conversationId, seq: 1, authorId: 'human', authorKind: 'human', kind: 'text', body, attachments: [],
    mentions: [], priority: 'normal', state: 'final', silent: false, meta: {}, createdAt: 1000, ...extra,
  };
}
const echo = (conversationId: string) => async (params: Record<string, unknown>) => stored(conversationId, String(params.clientId), String(params.body));

/** What the chat shows now: its stored messages' bodies, then its unsent lines' (state in brackets). */
function shown(conversationId: string): string[] {
  const list = messagesFor(conversationId).peek();
  const lines = unsentLines(pendingSends.peek().filter((line) => line.conversationId === conversationId), list);
  return [...list.map((message) => message.body), ...lines.map((line) => `${line.body} [${line.state}]`)];
}
const send = (conversationId: string, extra: { id?: string } = {}) =>
  sendDraft({ conversationId, body: draftFor(conversationId).peek().text, level: 'normal', mentions: () => [], ...extra });

test('the line shows before messages.send answers, under a message id the page made, and the stored message takes its place once', async () => {
  messagesFor('ch_now').value = [stored('ch_now', 'msg_earlier0001', 'earlier', { authorId: 'ag_1', authorKind: 'agent' })];
  let release!: (value: unknown) => void;
  answer = () => new Promise((resolve) => { release = resolve; });
  updateDraft('ch_now', { text: 'hello there' });
  const sending = send('ch_now');
  assert.deepEqual(shown('ch_now'), ['earlier', 'hello there [sending]'], 'synchronously after the tap');
  assert.equal(draftFor('ch_now').peek().text, '', 'the field is free at once');
  await new Promise((resolve) => setTimeout(resolve, 0));
  const id = String(calls.at(-1)!.clientId);
  assert.match(id, /^msg_[0-9a-z]{17}$/, 'the page made the message id');
  release(stored('ch_now', id, 'hello there'));
  assert.equal(await sending, true);
  assert.deepEqual(shown('ch_now'), ['earlier', 'hello there']);
});

test('the event with the stored message before the answer: no double while the answer is on its way', async () => {
  messagesFor('ch_echo').value = [];
  let release!: (value: unknown) => void;
  answer = () => new Promise((resolve) => { release = resolve; });
  updateDraft('ch_echo', { text: 'ping' });
  const sending = send('ch_echo');
  await new Promise((resolve) => setTimeout(resolve, 0));
  const message = stored('ch_echo', String(calls.at(-1)!.clientId), 'server rewrote the text');
  for (const fn of created) fn(message);
  putMessage(message);
  assert.deepEqual(shown('ch_echo'), ['server rewrote the text']);
  release(message);
  await sending;
  assert.deepEqual(shown('ch_echo'), ['server rewrote the text']);
});

test('an identical message with another id never hides a line', () => {
  const list = [stored('ch_same', 'msg_other00000001', 'ok')];
  const line = { id: 'msg_mine000000001', conversationId: 'ch_same', body: 'ok', attachments: [], createdAt: 2000, state: 'sending' as const };
  assert.deepEqual(unsentLines([line], list), [line]);
  assert.deepEqual(unsentLines([line], [...list, stored('ch_same', 'msg_mine000000001', 'anything')]), []);
});

test('no answer: the line waits (the field stays free), goes again with the same id at the next connect, and leaves', async () => {
  messagesFor('ch_wait').value = [];
  answer = async () => { throw lost(); };
  updateDraft('ch_wait', { text: 'do not lose me' });
  assert.equal(await send('ch_wait'), false);
  assert.deepEqual(shown('ch_wait'), ['do not lose me [waiting]']);
  assert.equal(draftFor('ch_wait').peek().text, '', 'not given back: it is on its way, not refused');
  const first = String(calls.at(-1)!.clientId);
  answer = echo('ch_wait');
  await reconnect();
  assert.equal(calls.at(-1)!.clientId, first, 'the PC that stored it already answers with the same message');
  assert.deepEqual(shown('ch_wait'), ['do not lose me']);
});

test('waiting lines go in their order, and a newer line waits behind them', async () => {
  messagesFor('ch_order').value = [];
  answer = async () => { throw lost(); };
  updateDraft('ch_order', { text: 'one' });
  await send('ch_order');
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  answer = async (params) => { if (params.body === 'one') await gate; return echo('ch_order')(params); };
  await reconnect();
  updateDraft('ch_order', { text: 'two' });
  const second = send('ch_order');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(calls.slice(-1).map((call) => call.body), ['one'], 'two waits for one');
  release();
  assert.equal(await second, true);
  assert.deepEqual(calls.slice(-2).map((call) => call.body), ['one', 'two']);
  assert.deepEqual(shown('ch_order'), ['one', 'two']);
});

test('a refusal gives the line back: into an empty field as typed, beside newer text otherwise', async () => {
  messagesFor('ch_no').value = [];
  answer = async () => { throw new RpcError({ code: 'bad_request', message: 'refused' }); };
  updateDraft('ch_no', { text: 'first note', replyTo: 'msg_quoted0000001' });
  assert.equal(await send('ch_no'), false);
  assert.deepEqual(shown('ch_no'), [], 'the line left the outbox');
  assert.deepEqual([draftFor('ch_no').peek().text, draftFor('ch_no').peek().replyTo], ['first note', 'msg_quoted0000001']);
  updateDraft('ch_no', { text: 'second' });
  const sending = send('ch_no');
  updateDraft('ch_no', { text: 'typed meanwhile' });
  await sending;
  assert.equal(draftFor('ch_no').peek().text, 'typed meanwhile\n\nsecond', 'nothing the person typed is written over');
});

test('a line still being transcribed shows, then goes under the same id', async () => {
  messagesFor('ch_take').value = [];
  addPending({ id: 'msg_take000000001', conversationId: 'ch_take', body: '', attachments: [], state: 'transcribing' });
  assert.deepEqual(shown('ch_take'), [' [transcribing]']);
  answer = echo('ch_take');
  updateDraft('ch_take', { text: 'heard words' });
  const sending = send('ch_take', { id: 'msg_take000000001' });
  assert.deepEqual(shown('ch_take'), ['heard words [sending]'], 'the same line, now with its words');
  assert.equal(await sending, true);
  assert.equal(calls.at(-1)!.clientId, 'msg_take000000001');
  assert.deepEqual(shown('ch_take'), ['heard words']);
});

test('a held dictation piece goes into the line, is uploaded before it, and leaves the take store', async () => {
  messagesFor('ch_held').value = [];
  const held = await takeStore.hold(new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/wav' }), 'take.wav', 'ch_held');
  updateDraft('ch_held', { text: 'with audio', attachments: [heldAttachment(held)] });
  answer = echo('ch_held');
  assert.equal(await send('ch_held'), true);
  assert.deepEqual((calls.at(-1)!.attachments as Array<{ fileId: string }>).map((file) => file.fileId), ['f'.repeat(64)]);
  assert.deepEqual(await takeStore.list(), [], 'the line carried it');
});
