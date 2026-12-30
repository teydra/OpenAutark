// The page's lines while no link to a PC stands (src/ui/chat/relay-sends.ts, 29.12.2026): a written line goes to the phone's app
// once, in order, and keeps its clock; its row or the PC's no comes back the same way; a file, a voice message and a secret wait
// for the link; a link in the middle sends the same id, so it counts once.
// Owns: these assertions. Never: a relay, the app (its port is a fake) or a real PC (rpc.call is a fake).

import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeIdb } from '../../helpers/fake-idb.ts';
import { ref, showChats } from './outbox-chats.ts';
import type { Message } from '../../../src/shared/model/chat.ts';

const idb = installFakeIdb(); // before the first import that asks whether this page has storage
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'Mozilla/5.0 AutarkAndroid/1', onLine: true } });

const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const calls: Array<Record<string, unknown>> = [];
const openers: Array<() => void> = [];
const fake = rpc as unknown as Record<string, unknown>;
fake.call = async (method: string, params: Record<string, unknown>) => {
  if (method !== 'messages.send') return { ok: true };
  calls.push(params);
  return message(String(params.conversationId), String(params.clientId), String(params.body));
};
fake.onOpen = (fn: () => void) => { openers.push(fn); return () => undefined; };
fake.on = () => () => undefined;
const { adoptPort } = await import('../../../src/ui/pwa/native-port.ts');
const { draftFor, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const { sendDraft } = await import('../../../src/ui/chat/composer/send.ts');
const { startChatOutbox } = await import('../../../src/ui/chat/pending-sends.ts');
const { wordsOnly } = await import('../../../src/ui/chat/relay-sends.ts');
const { messagesFor } = await import('../../../src/ui/lib/store.ts');
const { negotiated, session } = await import('../../../src/ui/lib/session.ts');

negotiated.value = session.value = { kind: 'owner', chatRefs: true, capabilities: [], secure: true, allowedMethods: [] };
await showChats('ch_go', 'ch_row', 'ch_no', 'ch_later', 'ch_mid', 'ch_full', 'ch_port', 'ch_old');
startChatOutbox();

let sent: Array<Record<string, unknown>> = [];
let port: { postMessage(raw: unknown): void; onmessage?: (event: { data: unknown }) => void; start(): void; close(): void };
const app = (msg: Record<string, unknown>) => port.onmessage!({ data: JSON.stringify(msg) });
const words = (what: string) => sent.filter((msg) => msg.t === 'texts' && msg.do === what);
const given = () => words('send').map((msg) => (msg.params as { body: string }).body);
/** The app's port, new: a fresh start of the app beside the same page. */
function appHere(): void {
  port = { postMessage: (raw) => { sent.push((typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<string, unknown>); }, start() {}, close() {} };
  adoptPort(port as unknown as MessagePort);
  app({ t: 'status', texts: true });
}
const linkGone = async () => { rpc.status.value = 'connecting'; await idb.idle(); };
const linkBack = async () => { rpc.status.value = 'open'; for (const fn of openers) fn(); await idb.idle(); };

function message(conversationId: string, id: string, body: string): Message {
  return {
    id, conversationId, seq: 1, authorId: 'human', authorKind: 'human', kind: 'text', body, attachments: [],
    mentions: [], priority: 'normal', state: 'final', silent: false, meta: { chatRef: ref(conversationId) }, createdAt: 1000,
  };
}
/** The PC's row of a line, as text-chats.ts sends it. */
const row = (conversationId: string, id: string, body: string, chatRef = ref(conversationId)) => ({
  k: 'messages', id, l: 1, at: 1000, by: 'dev_pc',
  s: {
    id, conversation_id: conversationId, author_id: 'human', author_kind: 'human', kind: 'text', body, attachments: '[]', mentions: '[]',
    priority: 'normal', state: 'final', silent: 0, meta: JSON.stringify({ chatRef }), created_at: 1000,
  },
});
const shown = (conversationId: string) => messagesFor(conversationId).peek().map((one) => (one.state === 'sending' ? `${one.body} [${one.meta.pending ?? 'sending'}]` : one.body));
async function write(conversationId: string, body: string): Promise<string> {
  updateDraft(conversationId, { text: body });
  void sendDraft({ conversationId, body, level: 'normal', mentions: () => [] });
  await idb.idle();
  return messagesFor(conversationId).peek().find((one) => one.body === body)!.id;
}

beforeEach(async () => { appHere(); await linkBack(); await linkGone(); sent = []; calls.length = 0; });

test('without a link a written line goes to the app once and in order, and keeps its clock', async () => {
  const one = await write('ch_go', 'one'), two = await write('ch_go', 'two');
  assert.deepEqual(given(), ['one', 'two']);
  assert.deepEqual(words('send').map((msg) => [msg.id, (msg.params as { clientId: string }).clientId]), [[one, one], [two, two]]);
  assert.equal((words('send')[0]!.params as { chatRef: string }).chatRef, ref('ch_go'));
  assert.deepEqual(shown('ch_go'), ['one [waiting]', 'two [waiting]']);
  assert.equal(calls.length, 0, 'nothing went to a PC');
});

test('its row settles it, is kept on the phone, and the app lets go of both', async () => {
  const id = await write('ch_row', 'hello');
  app({ t: 'texts', items: [{ n: 'n1', msg: { kind: 'row', rows: [row('ch_row', id, 'hello')] } }] });
  await idb.idle();
  assert.deepEqual(shown('ch_row'), ['hello'], 'like any other sent line');
  assert.ok([...idb.data.keys()].some((key) => key.endsWith(`messages/${id}`)), 'stored');
  assert.deepEqual(words('taken').map((msg) => msg.names), [['n1']]);
  assert.ok(words('forget').some((msg) => (msg.ids as string[]).includes(id)));
  await linkBack();
  assert.deepEqual(calls.filter((params) => params.clientId === id), [], 'the link does not send it again');
});

test('a row of another chat under the same number does not settle the line', async () => {
  const id = await write('ch_old', 'mine');
  app({ t: 'texts', items: [{ n: 'n2', msg: { kind: 'row', rows: [row('ch_old', id, 'mine', 'ref/another')] } }] });
  await idb.idle();
  await linkBack();
  assert.equal(calls.filter((params) => params.clientId === id).length, 1);
});

test('a no that means "not this way" leaves the line waiting; a final no gives the words back to the field', async () => {
  const id = await write('ch_no', 'not for you');
  app({ t: 'texts', items: [{ n: 'n3', msg: { kind: 'no', id, code: 'unavailable', message: 'Later.' } }] });
  await idb.idle();
  assert.deepEqual(shown('ch_no'), ['not for you [waiting]']);
  app({ t: 'texts', items: [{ n: 'n4', msg: { kind: 'no', id, code: 'forbidden', message: 'This device was removed.' } }] });
  await idb.idle();
  assert.deepEqual(shown('ch_no'), []);
  assert.equal(draftFor('ch_no').peek().text, 'not for you');
  assert.deepEqual(words('taken').map((msg) => msg.names), [['n3'], ['n4']]);
});

test('a link in the middle: the same id goes over it, and a row that comes late makes no second line', async () => {
  const id = await write('ch_mid', 'between');
  await linkBack();
  assert.equal(calls.filter((params) => params.clientId === id).length, 1);
  assert.deepEqual(shown('ch_mid'), ['between']);
  assert.ok(words('forget').some((msg) => (msg.ids as string[]).includes(id)));
  app({ t: 'texts', items: [{ n: 'n5', msg: { kind: 'row', rows: [row('ch_mid', id, 'between')] } }] });
  await idb.idle();
  assert.deepEqual(shown('ch_mid'), ['between']);
});

test('what the phone could not store is not taken: the app says it again', async () => {
  const id = await write('ch_full', 'no room');
  idb.full = true;
  const warn = console.warn;
  console.warn = () => undefined;
  app({ t: 'texts', items: [{ n: 'n6', msg: { kind: 'row', rows: [row('ch_full', id, 'no room')] } }] });
  await idb.idle();
  idb.full = false;
  console.warn = warn;
  assert.deepEqual(words('taken'), []);
  assert.deepEqual(shown('ch_full'), ['no room [waiting]']);
});

test('the app started again is given the line again; an app without this way gets nothing', async () => {
  await write('ch_port', 'again');
  sent = [];
  appHere();
  await idb.idle();
  assert.ok(given().includes('again'));
  app({ t: 'status', texts: false });
  sent = [];
  await write('ch_port', 'waits');
  assert.deepEqual(given(), []);
});

test('only words go: a file, a voice message, a secret and a refused line wait; the sound behind dictated words stays', () => {
  type Line = Parameters<typeof wordsOnly>[0];
  const line = { id: 'msg_x', body: 'hi', attachments: [], at: 1 } as unknown as Line;
  const file = { fileId: 'f1', name: 'a.wav', mime: 'audio/wav', size: 1 };
  assert.equal(wordsOnly(line), true);
  assert.equal(wordsOnly({ ...line, body: '' }), false);
  assert.equal(wordsOnly({ ...line, attachments: [file] }), false);
  assert.equal(wordsOnly({ ...line, attachments: [file], sentMarks: { dictated: [{ start: 0, end: 2, file: 'f1' }] } } as unknown as Line), true);
  assert.equal(wordsOnly({ ...line, speech: { source: 'voice', recording: 'f1' } } as unknown as Line), false);
  assert.equal(wordsOnly({ ...line, secrets: ['s1'] } as unknown as Line), false);
  assert.equal(wordsOnly({ ...line, refused: 'no' }), false);
});
