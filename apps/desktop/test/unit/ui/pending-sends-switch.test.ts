// 16.1.20 – one page, several people: what it keeps to send belongs to whoever wrote it (src/ui/chat/pending-sends.ts).
// A line sent offline is neither shown nor sent while somebody else is at the page, whatever it carries, and goes once when its
// author is back; nothing goes before the link has said whose it is; a switch while recordings go up stops the next one; a
// refusal that comes after its author left stays a refusal, past failed writes and a reload, and gives them the message back;
// a line that names no author, on a device that kept nothing about who was here (old-sends.ts), stays on the disk, for nobody to
// see or send.
// Owns: these assertions. Never: a real runtime (rpc.call, rpc.on and rpc.onOpen are fakes; page storage is a map).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { binding, draftSlot, lineSlot, ref, showChats } from './outbox-chats.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import type { OutboxLine } from '../../../src/ui/chat/pending-sends.ts';

(globalThis as unknown as { indexedDB: unknown }).indexedDB = {}; // makes lib/outbox.ts build its page adapter, replaced by a map below
const { rpc, RpcError } = await import('../../../src/ui/lib/rpc.ts');
const { pageStorage } = await import('../../../src/ui/lib/outbox.ts');

type Params = Record<string, unknown>;
const sent: Params[] = [];
const uploads: string[] = [];
const saves: Params[] = [];
const openers: Array<() => void> = [];
const stored = async (params: Params) => ({
  id: params.clientId, conversationId: params.conversationId, seq: sent.length, authorId: 'human', authorKind: 'human', kind: 'text',
  body: params.body, attachments: params.attachments ?? [], mentions: [], priority: 'normal', state: 'final', silent: false, meta: { chatRef: String(params.chatRef) }, createdAt: 1000,
}) as unknown as Message;
const refuse = async () => { throw new RpcError({ code: 'bad_request', message: 'Try another file.' }); };
let answer: (params: Params) => Promise<unknown> = stored;
let uploading: (() => Promise<void>) | undefined;
(rpc as unknown as { call: unknown }).call = async (method: string, params: Params) => {
  if (method === 'ui.saveDraft') { saves.push(params); return { ok: true }; }
  if (method === 'files.upload' || method === 'files.uploadChunk') {
    uploads.push(String(params.name));
    const file = { id: String(uploads.length).padStart(64, 'f'), name: params.name, mime: 'audio/wav', size: 3, createdAt: 1 };
    await uploading?.();
    return method === 'files.upload' ? file : { received: 3, file };
  }
  if (method !== 'messages.send') return { ok: true };
  sent.push(params);
  return answer(params);
};
(rpc as unknown as { onOpen: unknown }).onOpen = (fn: () => void) => { openers.push(fn); return () => undefined; };
(rpc as unknown as { on: unknown }).on = () => () => undefined;

const disk = new Map<string, unknown>();
let broken: (key: string) => boolean = () => false;
Object.assign(pageStorage!, {
  async get(key: string) { return structuredClone(disk.get(key)); },
  async set(key: string, value: unknown) { if (broken(key)) throw new Error('Storage full'); disk.set(key, structuredClone(value)); },
  async remove(key: string) { disk.delete(key); },
  async values(prefix: string) { return [...disk].filter(([key]) => key.startsWith(prefix)).map(([, value]) => structuredClone(value)); },
});

const { draftFor, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const { sendDraft } = await import('../../../src/ui/chat/composer/send.ts');
const { startChatOutbox } = await import('../../../src/ui/chat/pending-sends.ts');
const { heldAttachment, takeStore } = await import('../../../src/ui/lib/take-store.ts');
const { loadSession, session, sessionDisconnected } = await import('../../../src/ui/lib/session.ts');
const { messagesFor, route } = await import('../../../src/ui/lib/store.ts');
const { toasts } = await import('../../../src/ui/lib/toasts.ts');

type Who = NonNullable<typeof session.value>;
const person = (id: string) => ({ kind: 'person', chatRefs: true, secure: true, allowedMethods: [], person: { id } }) as unknown as Who;
const owner: Who = { kind: 'owner', chatRefs: true, secure: true, allowedMethods: [] };

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const until = async (done: () => boolean) => { for (let i = 0; i < 200 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5)); assert.ok(done(), 'in time'); };
/** The link opens; whose it is, it says only with `arrive`. */
const open = async () => { rpc.status.value = 'open'; for (const fn of openers) fn(); await settle(); };
const arrive = async (who: Who) => { rpc.status.value = 'open'; await loadSession(async () => who); await settle(); };
/** The link is gone; the page still knows who was here. */
const goOffline = () => { rpc.status.value = 'closed'; sessionDisconnected(); };

const text = (chat: string) => draftFor(chat).peek().text;
const send = (chat: string) => sendDraft({ conversationId: chat, body: text(chat), level: 'normal', mentions: () => [] });
const sentIn = (chat: string) => sent.filter((params) => params.conversationId === chat);
const shown = (chat: string) => messagesFor(chat).peek().map((message) => [message.body, message.state, message.meta.pending]);
const rows = (chat: string) => [...disk].filter(([key, value]) => key.startsWith('chat-v2:') && (value as OutboxLine).conversationId === chat).map(([, value]) => value as OutboxLine);
const wav = (sound: string) => new Blob([sound], { type: 'audio/wav' });

// What the page before left: two lines that do not say who wrote them (an older shape and today's without its author), and a refused one.
const REFUSED = 'Not sent: this chat is gone. Your message is back in the field.';
const kept = (id: string, chat: string, at: number, words: string) => ({ id, conversationId: chat, at, text: words, attachments: [], level: 'normal', body: words, mentions: [], as: 'normal' });
const unnamed = new Map<string, unknown>([
  ['chat:msg_0000000000older01', { id: 'msg_0000000000older01', conversationId: 'ch_old', at: 1, params: { conversationId: 'ch_old', body: 'older', mentions: [], priority: 'normal', clientId: 'msg_0000000000older01' }, draft: { text: 'older', level: 'normal' } }],
  ['chat:msg_0000000000older02', kept('msg_0000000000older02', 'ch_old', 2, 'old')],
]);
for (const [key, value] of unnamed) disk.set(key, structuredClone(value));
disk.set(lineSlot('ch_reload', 'msg_0000000000back03', 'person:per_a'), { ...kept('msg_0000000000back03', 'ch_reload', 3, 'from before the reload'), ...binding('ch_reload', 'person:per_a'), refused: REFUSED });
const reviewChat = 'ch_driver_reload', reviewId = 'msg_0000000000held01';
const review = { ...kept(reviewId, reviewChat, 4, 'held at restart'), ...binding(reviewChat), refused: 'Not sent: an agent was using this screen.', review: true };
disk.set(lineSlot(reviewChat, reviewId), structuredClone(review));
await showChats(
  'ch_old', 'ch_reload', 'ch_file', 'ch_take', 'ch_nobody', 'ch_upload',
  'ch_late', 'ch_unsaved_owner', 'ch_unsaved_owner_next', 'ch_unsaved_person', 'ch_unsaved_person_next',
  'ch_driver', reviewChat,
);
session.value = person('per_a'); // this device's copy of the last answer: no PC has confirmed it yet
startChatOutbox();

test('after a reload, without a PC: a refused line goes back into its author\'s field, is saved there, and is not sent again', async () => {
  await until(() => rows('ch_reload').length === 0);
  assert.equal(text('ch_reload'), 'from before the reload');
  assert.equal(draftFor('ch_reload').peek().notSent, REFUSED);
  assert.equal((disk.get(draftSlot('ch_reload', 'person:per_a:')) as { text: string }).text, 'from before the reload', 'the field is on the disk: the line could go');
  await open();
  await arrive(person('per_a'));
  assert.deepEqual(sentIn('ch_reload'), []);
  assert.deepEqual(shown('ch_reload'), []);
});

// A recording's chip after a restart is a plain file until it is matched with the kept recording: the line must know its author without that.
for (const [chat, file] of [
  ['ch_file', { fileId: 'a'.repeat(64), name: 'plan.pdf', mime: 'application/pdf', size: 3 }],
  ['ch_take', { fileId: 'b'.repeat(64), name: 'Recording 2026-12-24 10-00.webm', mime: 'audio/webm', size: 3 }],
] as const) {
  test(`${file.name} sent offline: the next person at the page neither sees nor sends the line; its author does, once`, async () => {
    await arrive(person('per_a'));
    goOffline();
    updateDraft(chat, { text: 'for the team', attachments: [file] });
    assert.equal(await send(chat), false);
    assert.deepEqual(shown(chat), [['for the team', 'sending', 'waiting']]);
    assert.deepEqual(rows(chat).map((line) => [line.recordKey, line.recordings]), [[binding(chat, 'person:per_a').recordKey, undefined]]);

    await open();
    assert.deepEqual(sentIn(chat), [], 'an open link that has not said whose it is gets nothing');
    await arrive(person('per_b'));
    assert.deepEqual(shown(chat), []);
    assert.equal(text(chat), '');
    updateDraft(chat, { text: 'my own words' });
    assert.equal(await send(chat), true);
    assert.deepEqual(sentIn(chat).map((params) => params.body), ['my own words']);
    assert.equal(rows(chat).length, 1, 'the other line waits on the disk');

    await arrive(person('per_a'));
    await until(() => rows(chat).length === 0);
    await open(); // a reconnect repeats nothing
    assert.deepEqual(sentIn(chat).map((params) => params.body), ['my own words', 'for the team']);
    assert.deepEqual(sentIn(chat)[1]!.attachments, [file]);
  });
}

test('nobody known at the page: Send takes nothing out of the field and keeps no line', async () => {
  await arrive(null as never); // no session came back
  assert.equal(session.peek(), null);
  const file = { fileId: 'c'.repeat(64), name: 'notes.txt', mime: 'text/plain', size: 3 };
  updateDraft('ch_nobody', { text: 'stays here', attachments: [file] });
  assert.equal(await send('ch_nobody'), false);
  await settle();
  assert.equal(text('ch_nobody'), 'stays here');
  assert.deepEqual(draftFor('ch_nobody').peek().attachments, [file]);
  assert.deepEqual([sentIn('ch_nobody'), rows('ch_nobody'), shown('ch_nobody')], [[], [], []]);
});

test('a switch while a line\'s recordings go up: the next one and the line itself wait for their author', async (t) => {
  const started = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
  t.after(() => { uploading = undefined; finish.resolve(); });
  await arrive(person('per_a'));
  const chips = [
    await takeStore.hold(wav('one'), 'One.wav', 'ch_upload', undefined, ref('ch_upload')),
    await takeStore.hold(wav('two'), 'Two.wav', 'ch_upload', undefined, ref('ch_upload')),
  ].map(heldAttachment);
  updateDraft('ch_upload', { text: 'both', attachments: chips });
  uploads.length = 0;
  uploading = async () => { started.resolve(); await finish.promise; };
  const going = send('ch_upload');
  await started.promise;
  await arrive(person('per_b'));
  uploading = undefined;
  finish.resolve();
  assert.equal(await going, false);
  await settle();
  assert.deepEqual(uploads, ['One.wav'], 'not one more byte on the other person\'s link');
  assert.deepEqual([sentIn('ch_upload'), shown('ch_upload')], [[], []]);
  assert.deepEqual(Object.keys(rows('ch_upload')[0]?.held ?? {}), chips.map((chip) => chip.fileId), 'both recordings are kept with the line');

  await arrive(person('per_a'));
  await until(() => rows('ch_upload').length === 0);
  assert.deepEqual(uploads, ['One.wav', 'One.wav', 'Two.wav']);
  assert.equal(sentIn('ch_upload').length, 1);
  assert.deepEqual((sentIn('ch_upload')[0]!.attachments as Array<{ name: string }>).map((file) => file.name), ['One.wav', 'Two.wav']);
});

test('refused after its author left, past two failed writes: it stays refused, never goes out again and returns to their field', async (t) => {
  const started = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
  t.after(() => { answer = stored; broken = () => false; finish.resolve(); });
  await arrive(person('per_a'));
  let failing = 2; // the line's own write, then its refusal's; the one after works again
  broken = (key) => key.startsWith('chat-v2:') && failing-- > 0;
  answer = async () => { started.resolve(); await finish.promise; return refuse(); };
  updateDraft('ch_late', { text: 'mine only' });
  const going = send('ch_late');
  await started.promise;
  assert.equal(rows('ch_late').length, 0, 'only this page has the line');
  await arrive(person('per_b'));
  finish.resolve();
  assert.equal(await going, false);
  answer = stored;
  assert.ok(failing <= 0, 'both writes failed');
  assert.match(rows('ch_late')[0]?.refused ?? '', /Try another file/, 'the disk has the refusal, not the line as it was sent');
  assert.deepEqual([text('ch_late'), shown('ch_late')], ['', []]);

  goOffline();
  session.value = person('per_a'); // back, and still without a PC
  await until(() => rows('ch_late').length === 0);
  assert.equal(text('ch_late'), 'mine only');
  assert.match(draftFor('ch_late').peek().notSent ?? '', /Try another file/);
  await open();
  await arrive(person('per_a'));
  assert.equal(sentIn('ch_late').length, 1);
});

for (const [who, scope] of [[owner, 'owner'], [person('per_a'), 'person:per_a:']] as const) {
  test(`a refused line whose field cannot be saved (${scope}) stays kept, holds up no other line and is not put in twice`, async (t) => {
    t.after(() => { answer = stored; broken = () => false; });
    const chat = `ch_unsaved_${who.kind}`;
    await arrive(who);
    broken = (key) => key === draftSlot(chat, scope) || key === draftSlot(`${chat}_next`, scope);
    answer = refuse;
    updateDraft(chat, { text: 'first' });
    assert.equal(await send(chat), false);
    answer = stored;
    assert.equal(text(chat), 'first');
    assert.match(rows(chat)[0]?.refused ?? '', /Try another file/, 'its only copy that outlives the page');
    updateDraft(`${chat}_next`, { text: 'second' });
    assert.equal(await send(`${chat}_next`), true);
    assert.equal(text(chat), 'first', 'still once');

    broken = () => false;
    await open(); // the next round
    await until(() => rows(chat).length === 0);
    assert.equal(text(chat), 'first');
    if (who.kind === 'owner') await until(() => saves.filter((save) => save.conversationId === chat).at(-1)?.text === 'first'); // the PC hears of it too
    else assert.equal((disk.get(draftSlot(chat, scope)) as { text: string }).text, 'first');
    assert.equal(sentIn(chat).length, 1);
  });
}

test('a line whose author nothing on the device tells stays on the disk as it was, neither shown nor sent, whoever is here', async () => {
  for (const who of [owner, person('per_a'), person('per_b')]) {
    await arrive(who);
    await open();
    assert.deepEqual([shown('ch_old'), sentIn('ch_old')], [[], []]);
  }
  for (const [key, value] of unnamed) assert.deepEqual(disk.get(key), value);
  rpc.status.value = 'closed';
});

test('a driver refusal stays on this device when the agent leaves: no automatic retry or draft sync', async (t) => {
  const chat = 'ch_driver';
  t.after(() => { answer = stored; goOffline(); });
  await arrive(owner);
  answer = async () => { throw new RpcError({ code: 'forbidden', message: 'Not posted.', details: { agentId: 'ag_driver' } }); };
  updateDraft(chat, { text: 'review me first' });
  assert.equal(await send(chat), false);
  const held = rows(chat)[0]!;
  assert.equal(held.id, sentIn(chat)[0]!.clientId);
  assert.equal(held.review, true);
  assert.match(held.refused ?? '', /agent/);
  assert.equal(held.text, 'review me first');
  answer = stored;
  goOffline();
  await open();
  await arrive(owner);
  assert.equal(sentIn(chat).length, 1);
  assert.deepEqual(rows(chat), [held]);
  assert.deepEqual([text(chat), shown(chat)], ['', []]);
  assert.equal(saves.some((save) => save.conversationId === chat && save.text), false);
});

test('a driver refusal loaded from disk needs an explicit restore in the original chat by its author', async (t) => {
  const restore = () => toasts.peek().find((toast) => toast.action?.label === 'Restore draft')?.action;
  t.after(() => { route.value = { view: 'chats' }; goOffline(); });
  await arrive(owner);
  route.value = { view: 'chat', id: reviewChat };
  const stale = restore();
  assert.ok(stale);
  await arrive(person('per_b'));
  assert.equal(restore(), undefined);
  stale.run();
  await settle();
  assert.equal(text(reviewChat), '');
  await arrive(owner);
  assert.deepEqual(rows(reviewChat), [review]);
  assert.equal(text(reviewChat), '');
  assert.equal(saves.some((save) => save.conversationId === reviewChat && save.text), false);
  const action = restore();
  assert.ok(action);
  action.run();
  await until(() => !rows(reviewChat).length);
  assert.equal(text(reviewChat), review.text);
  assert.equal(restore(), undefined);
  assert.deepEqual(sentIn(reviewChat), []);
});
