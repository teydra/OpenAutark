// Mika 29.11.2026 (S9, 0.3.23, task_9nehrs6z): a line sent offline showed its clock, then "Not confirmed: Your PC is not
// reachable right now – nothing was sent" with Send again once the network was back – it arrived only after a tap. Like
// WhatsApp, the line now waits in this device's outbox with its clientId and goes by itself when the PC answers again;
// the PC keeps one message per clientId (runtime/chat/service.ts send), so it arrives exactly once, also when the first
// try did arrive and only its answer was lost. Send again stays for a send the PC refused.
// Owns: these assertions (src/ui/chat/composer/send.ts flushHeld, pending-sends.ts, outbox-store.ts). Never: a real runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Message } from '../../../src/shared/model/chat.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { LOST_TEXT, NOT_SENT_PHONE, RpcError } from '../../../src/ui/lib/rpc-error.ts';
import type { KeyValue } from '../../../src/ui/lib/take-store.ts';

// The PC: one message per (chat, clientId), like ChatService.send's double-send guard.
const pc = new Map<string, Message>();
let seq = 0;
const sends: Array<Record<string, unknown>> = [];
/** How the next messages.send goes: 'store' answers, 'unsent' never left the phone, 'lost' arrived but its answer did not, 'refused' is a final no. */
let mode: 'store' | 'unsent' | 'lost' | 'refused' = 'store';
const openListeners: Array<() => void> = [];
(rpc as unknown as { onOpen: unknown }).onOpen = (fn: () => void) => { openListeners.push(fn); return () => undefined; };
(rpc as unknown as { call: unknown }).call = async (method: string, params: Record<string, unknown>) => {
  if (method === 'system.info') return { deviceId: 'pc_home' };
  if (method !== 'messages.send') return { ok: true };
  if (mode === 'unsent') throw new RpcError({ code: 'unavailable', message: NOT_SENT_PHONE });
  if (mode === 'refused') throw new RpcError({ code: 'forbidden', message: 'Only members can post in this chat.' });
  sends.push(params);
  const key = `${params.conversationId}/${params.clientId}`;
  let message = pc.get(key);
  if (!message) {
    message = {
      id: `msg_${++seq}`, conversationId: String(params.conversationId), seq, authorId: 'human', authorKind: 'human', kind: 'text',
      body: String(params.body), attachments: [], mentions: [], priority: 'normal', state: 'final', silent: false, meta: {},
      createdAt: 1000 + seq, clientId: String(params.clientId),
    };
    pc.set(key, message);
  }
  if (mode === 'lost') throw new RpcError({ code: 'unavailable', message: LOST_TEXT });
  return message;
};

const memory = new Map<string, unknown>();
const kv: KeyValue = {
  get: async (key) => memory.get(key),
  set: async (key, value) => { memory.set(key, structuredClone(value)); },
  remove: async (key) => { memory.delete(key); },
  values: async (prefix) => [...memory.entries()].filter(([key]) => key.startsWith(prefix)).map(([, value]) => value),
};

const { draftFor, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const { sendDraft, resendPending, flushHeld } = await import('../../../src/ui/chat/composer/send.ts');
const { pendingSends, unsentLines, restoreHeld } = await import('../../../src/ui/chat/pending-sends.ts');
const { useOutboxStorage } = await import('../../../src/ui/chat/outbox-store.ts');
const { messagesFor, systemInfo } = await import('../../../src/ui/lib/store.ts');
const { session } = await import('../../../src/ui/lib/session.ts');
const { checkedPhoneSession, forgetMemory } = await import('../../../src/ui/pwa/local-wipe.ts');
session.value = { kind: 'device', capabilities: [], secure: true, allowedMethods: [] } as unknown as NonNullable<typeof session.value>;
systemInfo.value = { deviceId: 'pc_home' } as NonNullable<typeof systemInfo.value>;
useOutboxStorage(kv);

/** What the chat shows: its stored messages, then its unsent lines (state and error in brackets). */
function shown(conversationId: string): string[] {
  const list = messagesFor(conversationId).peek();
  const lines = unsentLines(pendingSends.peek().filter((line) => line.conversationId === conversationId), list);
  return [...list.map((message) => message.body), ...lines.map((line) => `${line.body} [${line.state}${line.error ? `: ${line.error}` : ''}]`)];
}

/** Phone startup needs a fresh, successful account check after the socket opens. */
function openWithoutAccount(): void {
  checkedPhoneSession.value = false;
  rpc.status.value = 'open';
  for (const fn of openListeners) fn();
}

async function reconnect(): Promise<void> {
  openWithoutAccount();
  checkedPhoneSession.value = true; // loadAll verified this is still the account that owns the outbox.
  await flushHeld();
}

const storedFor = (conversationId: string): number => [...pc.keys()].filter((key) => key.startsWith(`${conversationId}/`)).length;

test('a line sent offline keeps its clock and goes by itself once the PC answers again – exactly once', async () => {
  rpc.status.value = 'closed';
  messagesFor('ch_air').value = [];
  mode = 'unsent'; // the queue gave up after 8 s: nothing went out
  updateDraft('ch_air', { text: 'sent in flight mode' });
  await sendDraft({ conversationId: 'ch_air', body: 'sent in flight mode', level: 'normal', mentions: () => [] });
  assert.deepEqual(shown('ch_air'), ['sent in flight mode [sending]'], 'waiting with its clock, no "Not confirmed" and no Send again');
  assert.equal(draftFor('ch_air').peek().text, '', 'the words stand in the chat, not back in the field');
  mode = 'store';
  await reconnect();
  assert.equal(storedFor('ch_air'), 1, 'it arrived without a tap');
  assert.deepEqual(shown('ch_air'), ['sent in flight mode'], 'once, as the stored message');
  assert.equal(pendingSends.peek().some((line) => line.conversationId === 'ch_air'), false);
});

test('the first try did arrive but its answer was lost: sent again with the same clientId, the PC shows it once', async () => {
  rpc.status.value = 'open';
  messagesFor('ch_lost').value = [];
  mode = 'lost';
  updateDraft('ch_lost', { text: 'answer went missing' });
  await sendDraft({ conversationId: 'ch_lost', body: 'answer went missing', level: 'normal', mentions: () => [] });
  rpc.status.value = 'closed';
  assert.deepEqual(shown('ch_lost'), ['answer went missing [sending]']);
  const first = sends.at(-1)!;
  mode = 'store';
  await reconnect();
  assert.equal(sends.at(-1)!.clientId, first.clientId, 'the same clientId again');
  assert.equal(storedFor('ch_lost'), 1, 'the PC holds it once');
  assert.deepEqual(shown('ch_lost'), ['answer went missing']);
});

test('lines that waited go in the order they were written; one that went no further waits for the next connection', async () => {
  rpc.status.value = 'closed';
  messagesFor('ch_order').value = [];
  mode = 'unsent';
  for (const body of ['one', 'two', 'three']) {
    updateDraft('ch_order', { text: body });
    await sendDraft({ conversationId: 'ch_order', body, level: 'normal', mentions: () => [] });
  }
  mode = 'store';
  const before = sends.length;
  await reconnect();
  assert.deepEqual(sends.slice(before).map((params) => params.body), ['one', 'two', 'three']);
  assert.deepEqual(shown('ch_order'), ['one', 'two', 'three']);
});

test('a send the PC refused is a real failure: Send again, and no automatic retry', async () => {
  rpc.status.value = 'open';
  messagesFor('ch_no').value = [];
  mode = 'refused';
  updateDraft('ch_no', { text: 'not allowed here' });
  assert.equal(await sendDraft({ conversationId: 'ch_no', body: 'not allowed here', level: 'normal', mentions: () => [] }), false);
  assert.deepEqual(shown('ch_no'), ['not allowed here [failed: Only members can post in this chat.]']);
  mode = 'store';
  const before = sends.length;
  await reconnect();
  assert.equal(sends.length, before, 'nothing goes by itself');
  assert.deepEqual(shown('ch_no'), ['not allowed here [failed: Only members can post in this chat.]']);
  const line = pendingSends.peek().find((item) => item.conversationId === 'ch_no')!;
  assert.equal(await resendPending(line.clientId), true, 'Send again still works');
  assert.deepEqual(shown('ch_no'), ['not allowed here']);
});

test('a Send again that meets no connection waits in the outbox instead of failing again', async () => {
  rpc.status.value = 'open';
  messagesFor('ch_again').value = [];
  mode = 'refused';
  await sendDraft({ conversationId: 'ch_again', body: 'second chance', level: 'normal', mentions: () => [] });
  const line = pendingSends.peek().find((item) => item.conversationId === 'ch_again')!;
  rpc.status.value = 'closed';
  await resendPending(line.clientId);
  assert.deepEqual(shown('ch_again'), ['second chance [sending]']);
  mode = 'store';
  await reconnect();
  assert.deepEqual(shown('ch_again'), ['second chance']);
  assert.equal(storedFor('ch_again'), 1);
});

test('a waiting line survives the app being closed: kept on the device, restored with its clock, sent once', async () => {
  rpc.status.value = 'closed';
  messagesFor('ch_kept').value = [];
  mode = 'unsent';
  await sendDraft({ conversationId: 'ch_kept', body: 'keep me', level: 'normal', mentions: () => [] });
  const line = pendingSends.peek().find((item) => item.conversationId === 'ch_kept')!;
  const kept = [...memory.values()].find((value) => (value as { clientId?: string }).clientId === line.clientId);
  assert.ok(kept, 'the waiting line is in the device storage');
  // A new start of the app: this page's memory is gone, the device storage is not.
  pendingSends.value = pendingSends.peek().filter((item) => item.clientId !== line.clientId);
  assert.deepEqual(shown('ch_kept'), []);
  await restoreHeld();
  assert.deepEqual(shown('ch_kept'), ['keep me [sending]'], 'back with its clock');
  mode = 'store';
  await reconnect();
  assert.equal(storedFor('ch_kept'), 1);
  assert.deepEqual(shown('ch_kept'), ['keep me']);
  assert.equal([...memory.values()].some((value) => (value as { clientId?: string }).clientId === line.clientId), false, 'sent: no longer kept');
});

test('a line with a pasted key waits in memory only, never in the device storage', async () => {
  rpc.status.value = 'closed';
  messagesFor('ch_key').value = [];
  mode = 'unsent';
  const body = 'my key sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA-AAAAAAAA';
  await sendDraft({ conversationId: 'ch_key', body, level: 'normal', mentions: () => [] });
  assert.equal(shown('ch_key').length, 1);
  assert.equal([...memory.values()].some((value) => JSON.stringify(value).includes('sk-ant-')), false);
  mode = 'store';
  await reconnect();
  assert.equal(storedFor('ch_key'), 1);
});

test('a socket opening must not send held lines before the account check; a different account discards them', async () => {
  checkedPhoneSession.value = false;
  rpc.status.value = 'closed';
  mode = 'unsent';
  await sendDraft({ conversationId: 'ch_old_account', body: 'old account only', level: 'normal', mentions: () => [] });
  assert.deepEqual(shown('ch_old_account'), ['old account only [sending]']);
  mode = 'store';
  openWithoutAccount();
  await flushHeld();
  assert.equal(storedFor('ch_old_account'), 0, 'an open socket is not proof of account ownership');
  assert.deepEqual(shown('ch_old_account'), ['old account only [sending]'], 'the outbox survives an ordinary reconnect');
  forgetMemory(); // a different account was detected, before the new connection becomes ready
  checkedPhoneSession.value = true;
  await flushHeld();
  assert.equal(storedFor('ch_old_account'), 0, 'nothing can be sent by the new account');
  assert.deepEqual(shown('ch_old_account'), []);
});

test('a late send rejection after account erasure cannot revive the old draft or outbox line', async () => {
  const ch = 'ch_previous';
  rpc.status.value = 'open';
  checkedPhoneSession.value = true;
  updateDraft(ch, { text: 'do not keep this on the next account' });
  let fail!: (error: Error) => void;
  const previous = rpc.call;
  rpc.call = ((method: string, params: unknown) => method === 'messages.send' ?
    new Promise((_, reject) => { fail = reject; }) : (previous as Function)(method, params)) as typeof rpc.call;
  try {
    const sending = sendDraft({ conversationId: ch, body: draftFor(ch).peek().text, level: 'normal', mentions: () => [] });
    assert.equal(typeof fail, 'function');
    forgetMemory();
    fail(new RpcError({ code: 'forbidden', message: 'late failure from the old PC' }));
    assert.equal(await sending, false);
    assert.equal(draftFor(ch).peek().text, '');
    assert.equal(pendingSends.peek().some((line) => line.conversationId === ch), false);
    assert.equal([...memory.values()].some((value) => (value as { conversationId?: string }).conversationId === ch), false);
  } finally { rpc.call = previous; }
});

for (const again of [false, true]) {
  test(`a late connection failure after a wipe puts nothing into the outbox (${again ? 'Send again' : 'first send'})`, async () => {
    const ch = again ? 'ch_late_again' : 'ch_late_first';
    const inOutbox = () => [...memory.values()].some((value) => (value as { conversationId?: string }).conversationId === ch);
    rpc.status.value = 'open';
    checkedPhoneSession.value = true;
    systemInfo.value = { deviceId: 'pc_home' } as NonNullable<typeof systemInfo.value>; // the wipe of the test before emptied it
    if (again) {
      mode = 'refused';
      await sendDraft({ conversationId: ch, body: 'wiped', level: 'normal', mentions: () => [] });
    }
    let fail!: (error: Error) => void;
    const previous = rpc.call;
    rpc.call = ((method: string, params: unknown) => method === 'messages.send' ?
      new Promise((_, reject) => { fail = reject; }) : (previous as Function)(method, params)) as typeof rpc.call;
    try {
      const line = pendingSends.peek().find((item) => item.conversationId === ch);
      const sending = again ? resendPending(line!.clientId) : sendDraft({ conversationId: ch, body: 'wiped', level: 'normal', mentions: () => [] });
      await new Promise((resolve) => setImmediate(resolve)); // Send again first asks which PC this is
      forgetMemory();
      fail(new RpcError({ code: 'unavailable', message: LOST_TEXT })); // the kind of failure that holds a line
      assert.equal(await sending, false);
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(inOutbox(), false);
      assert.equal(pendingSends.peek().some((item) => item.conversationId === ch), false);
      mode = 'store';
    } finally { rpc.call = previous; }
    await reconnect();
    assert.equal(storedFor(ch), 0, 'the next connection has nothing to send');
  });
}
