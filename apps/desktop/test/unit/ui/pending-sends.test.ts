// The page's chat outbox (src/ui/chat/pending-sends.ts, composer/send.ts; owner 24.11.2026 task_ec8e4ztn and Schlank
// 26.11.2026 "sending from the phone does not work well"): a sent line stands in its chat at once, before messages.send
// answers, under a message id the page made; the stored message (that id) takes its place once, whether its event
// comes before or after the answer; a line no PC answered waits and goes again with the same id at the next connect,
// oldest first; only a refusal gives its text back to the field (beside newer text); a held dictation piece goes into
// the line and is uploaded before it; an event alone cannot settle a line whose answer was lost; a line without an answer waits and goes again by itself
// (every connect, and while connected after 5 s doubling to 60 s) – there is no "Send again".
// Owns: these assertions. Never: a real runtime (rpc.call, rpc.on and rpc.onOpen are fakes).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { binding, ref, showChats } from './outbox-chats.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import { RpcError, rpc } from '../../../src/ui/lib/rpc.ts';

const calls: Array<Record<string, unknown>> = [];
let answer: (params: Record<string, unknown>) => Promise<unknown> = async () => ({});
const openers: Array<() => void> = [];
const created: Array<(message: Message) => void> = [];
(rpc as unknown as { call: unknown }).call = async (method: string, params: Record<string, unknown>) => {
  if (method === 'files.uploadChunk') return { file: { id: 'f'.repeat(64), name: params.name, mime: 'audio/wav', size: 3 } };
  if (method !== 'messages.send') return { ok: true };
  calls.push(params);
  return answer(params);
};
(rpc as unknown as { onOpen: unknown }).onOpen = (fn: () => void) => { openers.push(fn); return () => undefined; };
(rpc as unknown as { on: unknown }).on = (event: string, fn: (message: Message) => void) => { if (event === 'message.created') created.push(fn); return () => undefined; };
const { draftFor, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const { sendDraft } = await import('../../../src/ui/chat/composer/send.ts');
const { addPending, startChatOutbox } = await import('../../../src/ui/chat/pending-sends.ts');
const { heldAttachment, takeStore } = await import('../../../src/ui/lib/take-store.ts');
const { messagesFor, putMessage } = await import('../../../src/ui/lib/store.ts');
const { negotiated, session } = await import('../../../src/ui/lib/session.ts');
negotiated.value = session.value = { kind: 'owner', chatRefs: true, capabilities: [], secure: true, allowedMethods: [] };
rpc.status.value = 'open'; // the PC is there and has said whose page this is
await showChats(
  'ch_now', 'ch_echo', 'ch_same', 'ch_wait', 'ch_order', 'ch_no', 'ch_boom', 'ch_big', 'ch_gone',
  'ch_deny', 'ch_long', 'ch_take', 'ch_held', 'ch_voice', 'ch_edited', 'ch_event', 'ch_again', 'ch_down',
  'ch_side1', 'ch_side2', 'ch_side3',
);
startChatOutbox();

const lost = () => new RpcError({ code: 'unavailable', message: 'Connection to the runtime was lost.' });
const reconnect = async () => { rpc.status.value = 'open'; for (const fn of openers) fn(); await new Promise((resolve) => setTimeout(resolve, 0)); };

function stored(conversationId: string, id: string, body: string, extra: Partial<Message> = {}): Message {
  return {
    id, conversationId, seq: 1, authorId: 'human', authorKind: 'human', kind: 'text', body, attachments: [],
    mentions: [], priority: 'normal', state: 'final', silent: false, meta: { chatRef: ref(conversationId) }, createdAt: 1000, ...extra,
  };
}
const echo = (conversationId: string) => async (params: Record<string, unknown>) => stored(conversationId, String(params.clientId), String(params.body));

/** What the chat shows now – one list: its stored messages' bodies, a line on its way with its state in brackets. */
function shown(conversationId: string): string[] {
  return messagesFor(conversationId).peek().map((message) => (message.state === 'sending' ? `${message.body} [${message.meta.pending ?? 'sending'}]` : message.body));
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

test('a line on its way is a message of the list: an identical message with another id never replaces it, the PC\'s row with its id does – in the place of the stored rows', () => {
  messagesFor('ch_same').value = [stored('ch_same', 'msg_other00000001', 'ok')];
  addPending({ id: 'msg_mine000000001', conversationId: 'ch_same', body: 'ok', attachments: [] });
  const line = messagesFor('ch_same').peek().find((message) => message.id === 'msg_mine000000001')!;
  assert.deepEqual([line.state, line.seq, line.authorId], ['sending', 1, 'human'], 'it stands after the newest stored line, at its seq');
  assert.deepEqual(shown('ch_same'), ['ok', 'ok [transcribing]']);
  putMessage(stored('ch_same', 'msg_later000000001', 'later', { seq: 2 }));
  assert.deepEqual(shown('ch_same'), ['ok', 'later', 'ok [transcribing]'], 'a row that arrives meanwhile stands before it');
  putMessage(stored('ch_same', 'msg_mine000000001', 'anything', { seq: 3 }));
  assert.deepEqual(shown('ch_same'), ['ok', 'later', 'anything'], 'the PC\'s row with the same id replaces the line (one id, one line)');
  assert.deepEqual(messagesFor('ch_same').peek().map((message) => message.seq), [1, 2, 3]);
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
  const { dictatedDrafts, markDictated } = await import('../../../src/ui/chat/composer/draft-speech.ts');
  updateDraft('ch_no', { text: 'first note', replyTo: 'msg_quoted0000001' });
  markDictated('ch_no');
  assert.equal(await send('ch_no'), false);
  assert.deepEqual(shown('ch_no'), [], 'the line left the outbox');
  assert.deepEqual([draftFor('ch_no').peek().text, draftFor('ch_no').peek().replyTo], ['first note', 'msg_quoted0000001']);
  assert.equal(draftFor('ch_no').peek().notSent, 'Not sent: refused. Your message is back in the field.', '3.1.185: one plain line stays above the field – no toast that vanishes');
  assert.ok(calls.at(-1)!.speech, 'it went out as dictated');
  assert.equal(dictatedDrafts.value.has(binding('ch_no').recordKey), true, 'and is dictated text again in the field: the next Send says so too');
  updateDraft('ch_no', { text: 'second' });
  const sending = send('ch_no');
  updateDraft('ch_no', { text: 'typed meanwhile' });
  await sending;
  assert.equal(draftFor('ch_no').peek().text, 'typed meanwhile\n\nsecond', 'nothing the person typed is written over');
  assert.ok(draftFor('ch_no').peek().notSent, 'the refused second line says so too');
  answer = echo('ch_no');
  assert.equal(await send('ch_no'), true);
  assert.equal(draftFor('ch_no').peek().notSent, undefined, 'sending again clears the line');
});

test('3.1.185: an unexpected failure while connected is no refusal – the line waits and nothing is given back', async () => {
  messagesFor('ch_boom').value = [];
  answer = async () => { throw new TypeError('boom'); };
  updateDraft('ch_boom', { text: 'keep waiting' });
  assert.equal(await send('ch_boom'), false);
  assert.deepEqual(shown('ch_boom'), ['keep waiting [waiting]']);
  assert.equal(draftFor('ch_boom').peek().text, '');
  assert.equal(draftFor('ch_boom').peek().notSent, undefined);
  answer = echo('ch_boom');
  await reconnect();
  assert.deepEqual(shown('ch_boom'), ['keep waiting'], 'and it goes by itself');
});

test('3.1.185: a held piece over 300 MB is a refusal – the text and the piece come back with the reason, no clock that never ends', async () => {
  messagesFor('ch_big').value = [];
  const piece = Object.defineProperty(new Blob(['x'], { type: 'audio/webm' }), 'size', { value: 301 * 1024 * 1024 }); // its size only, not the memory
  const held = await takeStore.hold(piece, 'Recording.webm', 'ch_big', undefined, ref('ch_big'));
  updateDraft('ch_big', { text: 'long dictation', attachments: [heldAttachment(held)] });
  const before = calls.length;
  assert.equal(await send('ch_big'), false);
  assert.equal(calls.length, before, 'it never reached messages.send');
  assert.deepEqual(shown('ch_big'), [], 'the line left the outbox');
  assert.equal(draftFor('ch_big').peek().text, 'long dictation');
  assert.equal(draftFor('ch_big').peek().attachments.length, 1, 'the piece is a held chip in the field again');
  assert.equal(draftFor('ch_big').peek().notSent, 'Not sent: Recording.webm is larger than 300 MB. Your message is back in the field.');
  updateDraft('ch_big', { text: '', attachments: [] }); // the person's field holds the piece now, and as long as its chip stands there the piece stays;
  for (const piece of await takeStore.list()) await takeStore.drop(piece.key, undefined, piece.chatRef); // this test leaves both as it found them
});

test('3.1.185: the line above the field is short and plain: a chat that is gone, a chat you cannot write in, a long reason cut', async () => {
  for (const [chat, error, words] of [
    ['ch_gone', new RpcError({ code: 'not_found', message: 'Conversation ch_gone not found in table conversations' }), 'this chat is gone'],
    ['ch_deny', new RpcError({ code: 'forbidden', message: 'permission check failed: role viewer' }), "you can't write in this chat"],
    ['ch_long', new RpcError({ code: 'bad_request', message: 'x'.repeat(300) }), 'x'.repeat(120)],
  ] as const) {
    messagesFor(chat).value = [];
    answer = async () => { throw error; };
    updateDraft(chat, { text: 'try' });
    assert.equal(await send(chat), false);
    assert.equal(draftFor(chat).peek().notSent, `Not sent: ${words}. Your message is back in the field.`);
  }
});

test('a line still being transcribed shows, then goes under the same id', async () => {
  messagesFor('ch_take').value = [];
  addPending({ id: 'msg_take000000001', conversationId: 'ch_take', body: '', attachments: [] });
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
  const held = await takeStore.hold(new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/wav' }), 'take.wav', 'ch_held', undefined, ref('ch_held'));
  updateDraft('ch_held', { text: 'with audio', attachments: [heldAttachment(held)] });
  answer = echo('ch_held');
  assert.equal(await send('ch_held'), true);
  assert.deepEqual((calls.at(-1)!.attachments as Array<{ fileId: string }>).map((file) => file.fileId), ['f'.repeat(64)]);
  assert.deepEqual(await takeStore.list(), [], 'the line carried it');
});

test('wish 18.12.2026: a voice message goes out naming its recording as uploaded; a refusal gives it back as one', async () => {
  const { markDictated } = await import('../../../src/ui/chat/composer/draft-speech.ts');
  messagesFor('ch_voice').value = [];
  const held = await takeStore.hold(new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/wav' }), 'Dictation.wav', 'ch_voice', undefined, ref('ch_voice'));
  const chip = heldAttachment(held);
  updateDraft('ch_voice', { text: 'on my way', attachments: [chip] });
  markDictated('ch_voice', chip.fileId);
  const recording = () => (calls.at(-1)!.speech as { recording?: string }).recording;
  let refuse!: (error: Error) => void;
  answer = () => new Promise((_, reject) => { refuse = reject; });
  const sending = send('ch_voice');
  assert.deepEqual(messagesFor('ch_voice').peek().at(-1)!.meta.dictation, { fileId: chip.fileId }, 'the line on its way looks like a voice message');
  while (!refuse) await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(recording(), 'f'.repeat(64));
  refuse(new RpcError({ code: 'bad_request', message: 'refused' }));
  assert.equal(await sending, false);
  const back = draftFor('ch_voice').peek();
  assert.deepEqual([back.text, back.attachments.map((file) => file.name)], ['on my way', ['Dictation.wav']]);
  answer = echo('ch_voice');
  assert.equal(await send('ch_voice'), true);
  assert.equal(recording(), 'f'.repeat(64), 'and the next Send sends a voice message again');
  assert.deepEqual(await takeStore.list(), []);
});

test('review PR 818: a given back voice message whose text is edited goes out as dictated text with its recording as a plain file', async () => {
  const { markDictated } = await import('../../../src/ui/chat/composer/draft-speech.ts');
  messagesFor('ch_edited').value = [];
  const file = { fileId: 'a'.repeat(64), name: 'Dictation.wav', mime: 'audio/wav', size: 3 };
  updateDraft('ch_edited', { text: 'at ten', attachments: [file] });
  markDictated('ch_edited', file.fileId);
  answer = () => Promise.reject(new RpcError({ code: 'bad_request', message: 'refused' }));
  assert.equal(await send('ch_edited'), false);
  updateDraft('ch_edited', { text: 'at eleven' }); // typed in the field
  answer = echo('ch_edited');
  const sending = send('ch_edited');
  assert.equal(messagesFor('ch_edited').peek().at(-1)!.meta.dictation, undefined, 'shown with its words, not folded behind a player');
  assert.equal(await sending, true);
  const sent = calls.at(-1)! as { body?: string; speech?: { recording?: string }; attachments: Array<{ fileId: string }> };
  assert.deepEqual([!!sent.speech, sent.speech?.recording, sent.attachments.map((entry) => entry.fileId)], [true, undefined, [file.fileId]]);
});

test('an event shows the message but only a confirmed retry settles a line whose answer was lost, and a key the PC saved is said once', async () => {
  const { toasts } = await import('../../../src/ui/lib/toasts.ts');
  const saved = () => toasts.peek().filter((toast) => toast.title === 'Saved 1 key in Secrets').length;
  messagesFor('ch_event').value = [];
  let fail!: (error: unknown) => void;
  answer = () => new Promise((_resolve, reject) => { fail = reject; });
  updateDraft('ch_event', { text: 'the token abc' });
  const sending = send('ch_event');
  await new Promise((resolve) => setTimeout(resolve, 0));
  const message = stored('ch_event', String(calls.at(-1)!.clientId), 'the token secret://sec_1');
  for (const fn of created) fn(message);
  putMessage(message);
  await new Promise((resolve) => setTimeout(resolve, 0));
  fail(lost());
  assert.equal(await sending, false, 'an event is not the answer to this Send');
  assert.deepEqual(shown('ch_event'), ['the token secret://sec_1']);
  assert.equal(saved(), 0, 'no notice before acknowledgement');
  const before = calls.length;
  answer = async () => message;
  await reconnect();
  assert.equal(calls.length, before + 1);
  assert.deepEqual([calls.at(-1)!.clientId, calls.at(-1)!.chatRef], [message.id, ref('ch_event')]);
  assert.deepEqual(shown('ch_event'), ['the token secret://sec_1']);
  assert.equal(saved(), 1);

  let release!: (value: unknown) => void;
  answer = () => new Promise((resolve) => { release = resolve; });
  updateDraft('ch_event', { text: 'another xyz' });
  const second = send('ch_event');
  await new Promise((resolve) => setTimeout(resolve, 0));
  const other = stored('ch_event', String(calls.at(-1)!.clientId), 'another secret://sec_2');
  for (const fn of created) fn(other);
  putMessage(other);
  await new Promise((resolve) => setTimeout(resolve, 0));
  release(other);
  assert.equal(await second, true);
  assert.equal(saved(), 2, 'one notice per line, though its event and its answer both came');
});

test('a line that got no answer stays waiting and is given again by itself – no "Send again" – while connected, after a wait that doubles', async (t) => {
  const { mock } = await import('node:test');
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)); };
  const timesFor = (id: string) => calls.filter((call) => call.clientId === id).length;
  messagesFor('ch_again').value = [];
  rpc.status.value = 'open';
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => { mock.timers.reset(); rpc.status.value = 'connecting'; });
  answer = async () => { throw lost(); };
  updateDraft('ch_again', { text: 'once more' });
  assert.equal(await send('ch_again'), false);
  const sendingOf = (conversationId: string) => messagesFor(conversationId).peek().find((item) => item.state === 'sending');
  const line = sendingOf('ch_again')!;
  assert.equal(line.meta.pending, 'waiting', 'no answer is no failure: it keeps its clock');
  assert.equal(timesFor(line.id), 1);
  mock.timers.tick(4_999);
  await settle();
  assert.equal(timesFor(line.id), 1, 'not before the first wait (5 s) is over');
  mock.timers.tick(1);
  await settle();
  assert.equal(timesFor(line.id), 2, 'given again by itself, with the same id');
  assert.equal(sendingOf('ch_again')?.meta.pending, 'waiting', 'still no answer: still waiting, nothing warns');
  mock.timers.tick(9_999);
  await settle();
  assert.equal(timesFor(line.id), 2, 'the second wait is twice as long (10 s)');
  answer = echo('ch_again');
  mock.timers.tick(1);
  await settle();
  assert.equal(timesFor(line.id), 3);
  assert.deepEqual(shown('ch_again'), ['once more'], 'a PC has it: the stored message took the line\'s place');
  assert.equal(sendingOf('ch_again'), undefined);
  mock.timers.tick(120_000);
  await settle();
  assert.equal(timesFor(line.id), 3, 'delivered: no further try');
});

test('no timer retries while the connection is not open; the next connect gives the line', async () => {
  messagesFor('ch_down').value = [];
  rpc.status.value = 'closed';
  answer = async () => { throw lost(); };
  updateDraft('ch_down', { text: 'offline line' });
  assert.equal(await send('ch_down'), false);
  const line = messagesFor('ch_down').peek().find((item) => item.state === 'sending')!;
  assert.equal(line.meta.pending, 'waiting');
  const before = calls.length;
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(calls.length, before, 'no timer while closed');
  answer = echo('ch_down');
  await reconnect();
  assert.equal(calls.at(-1)!.clientId, line.id);
  assert.deepEqual(shown('ch_down'), ['offline line']);
  rpc.status.value = 'connecting';
});

test('two chats are refused at once while a third still sends: each text comes back once to its own field, the third arrives once', async (t) => {
  t.after(() => { rpc.status.value = 'connecting'; });
  rpc.status.value = 'open';
  const refused = ['ch_side1', 'ch_side2'], slow = 'ch_side3';
  let refuse!: () => void, arrive!: () => void;
  const refusing = new Promise<void>((resolve) => { refuse = resolve; });
  const arriving = new Promise<void>((resolve) => { arrive = resolve; });
  answer = async (params) => {
    if (params.conversationId === slow) { await arriving; return echo(slow)(params); }
    await refusing;
    throw new RpcError({ code: 'bad_request', message: 'refused' });
  };
  const before = calls.length;
  const sending = [...refused, slow].map((chat) => { updateDraft(chat, { text: `words for ${chat}` }); return send(chat); });
  for (let i = 0; i < 100 && calls.length < before + 3; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, before + 3, 'all three are on their way side by side');
  refuse();
  assert.deepEqual(await Promise.all(sending.slice(0, 2)), [false, false]);
  const back = () => {
    for (const chat of refused) {
      assert.equal(draftFor(chat).peek().text, `words for ${chat}`);
      assert.deepEqual(shown(chat), []);
    }
  };
  back();
  assert.deepEqual(shown(slow), [`words for ${slow} [sending]`]);
  arrive();
  assert.equal(await sending[2], true);
  await reconnect();
  back();
  assert.deepEqual(shown(slow), [`words for ${slow}`]);
  assert.equal(calls.length, before + 3, 'nothing went a second time');
});
