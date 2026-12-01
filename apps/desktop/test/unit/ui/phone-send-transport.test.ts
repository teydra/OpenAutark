// Reconnect drives the real rpc.ts queue and frame admission, not a stubbed rpc.call; the account tests also run the real
// loadAll, composer send, outbox and IndexedDB gate over it (the PC, IndexedDB and localStorage are fakes).
// Owns: a phone must never put account-bound writes into the reconnect queue, never carries unsent text into another
// account, and still chats – from memory only – with an older PC that names no account.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';

type Frame = { id: number; method?: string; params?: Record<string, unknown>; token?: string };
type Reply = { result: unknown } | { error: { code: string; message: string } };
class Socket {
  static latest: Socket;
  /** The PC answering by itself; undefined leaves a call waiting. */
  static pc: ((frame: Frame) => Reply | undefined) | null = null;
  readonly frames: Frame[] = [];
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  onclose?: (event: { code: number }) => void;
  constructor() { Socket.latest = this; }
  send(data: string): void {
    const frame = JSON.parse(data) as Frame;
    this.frames.push(frame);
    const reply = frame.method ? Socket.pc?.(frame) : undefined;
    if (reply) queueMicrotask(() => this.reply(frame, reply));
  }
  close(): void { this.onclose?.({ code: 1006 }); }
  reply(frame: Frame, reply: Reply): void { this.onmessage?.({ data: JSON.stringify({ id: frame.id, ...reply }) }); }
  answer(frame: Frame, result: unknown): void { this.reply(frame, { result }); }
  admit(): void { this.onopen?.(); this.answer(this.frames.find((frame) => frame.method === 'system.info')!, { version: '0.3.26' }); }
  sends(): Frame[] { return this.frames.filter((frame) => frame.method === 'messages.send'); }
}

// What this device keeps: one IndexedDB store and localStorage.
const disk = new Map<string, unknown>();
const kept = new Map<string, string>();
function request<T>(result: T) {
  const req: { result: T; onsuccess?: () => void } = { result };
  queueMicrotask(() => req.onsuccess?.());
  return req;
}
const objectStore = {
  get: (key: string) => request(disk.get(key)),
  put: (value: unknown, key: string) => { disk.set(key, structuredClone(value)); },
  delete: (key: string) => { disk.delete(key); },
  clear: () => { disk.clear(); },
  openCursor: (range: { from: string; to: string }) => {
    const entries = [...disk].filter(([key]) => key >= range.from && key <= range.to);
    const req: { result: unknown; onsuccess?: () => void } = { result: null };
    const next = () => {
      const entry = entries.shift();
      req.result = entry ? { value: entry[1], delete: () => disk.delete(entry[0]), continue: next } : null;
      req.onsuccess?.();
    };
    queueMicrotask(next);
    return req;
  },
};
const database = { close() {}, transaction: () => {
  const tx: { objectStore: () => typeof objectStore; oncomplete?: () => void } = { objectStore: () => objectStore };
  setImmediate(() => tx.oncomplete?.());
  return tx;
} };
function define(globals: Record<string, unknown>): void {
  for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}
define({
  indexedDB: { open: () => request(database) },
  IDBKeyRange: { bound: (from: string, to: string) => ({ from, to }) },
  localStorage: {
    get length() { return kept.size; },
    key: (index: number) => [...kept.keys()][index] ?? null,
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => { kept.set(key, value); },
    removeItem: (key: string) => { kept.delete(key); },
  },
});

mock.timers.enable({ apis: ['setTimeout'] }); // the whole file: rpc.ts keeps its liveness timers across the tests

const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const { checkedPhoneSession } = await import('../../../src/ui/pwa/phone-session-gate.ts');
const { forgetMemory } = await import('../../../src/ui/pwa/local-wipe.ts');
const { offlineStorageReady } = await import('../../../src/ui/pwa/wipe-marker.ts');
const { offlineNeedsNewerPC } = await import('../../../src/ui/pwa/offline-messages.ts');
const { loadAll, loadError } = await import('../../../src/ui/lib/store.ts');
const { session } = await import('../../../src/ui/lib/session.ts');
const { draftFor, flushAllDrafts, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const { sendDraft } = await import('../../../src/ui/chat/composer/send.ts');
const { pendingSends } = await import('../../../src/ui/chat/pending-sends.ts');

test('the real phone transport drains innocent reads but never queues unverified messages or drafts', async () => {
  define({ window: new EventTarget(), document: new EventTarget(), WebSocket: Socket,
    location: { protocol: 'https:', host: 'phone.invalid', hash: '' } });
  const send = () => rpc.call('messages.send', { conversationId: 'ch1', body: 'private' });
  await assert.rejects(send(), { code: 'unavailable' });
  await assert.rejects(rpc.call('ui.saveDraft', { conversationId: 'ch1', text: 'private' }), { code: 'unavailable' });
  await assert.rejects(rpc.call('files.uploadChunk', {} as never), { code: 'unavailable' });
  const read = rpc.call('session.info');
  const first = Socket.latest;
  first.admit();
  assert.equal(first.frames.some((frame) => frame.method === 'messages.send' || frame.method === 'ui.saveDraft' || frame.method === 'files.uploadChunk'), false);
  first.answer(first.frames.find((frame) => frame.method === 'session.info')!, {});
  await read;
  await assert.rejects(send(), { code: 'unavailable' });
  checkedPhoneSession.value = true;
  const live = send();
  first.answer(first.frames.find((frame) => frame.method === 'messages.send')!, {});
  await live;
  await Promise.resolve();
  first.close();
  await assert.rejects(send(), { code: 'unavailable' });
  rpc.refresh();
  const second = Socket.latest;
  assert.notEqual(first, second);
  second.admit();
  assert.equal(second.frames.some((frame) => frame.method === 'messages.send'), false);
  assert.equal(checkedPhoneSession.value, false);
});

test('an edit or a delete never waits for a connection whose account is not checked yet', async () => {
  const late: string[] = [];
  const change = () => {
    for (const call of [rpc.call('messages.edit', { id: 'msg_1', body: 'edited text' }), rpc.call('messages.delete', { id: 'msg_1' })]) {
      call.catch((error: { code: string }) => { late.push(error.code); });
    }
  };
  const changes = (socket: Socket) => socket.frames.filter((frame) => frame.method === 'messages.edit' || frame.method === 'messages.delete');
  Socket.latest.close();
  change();
  rpc.refresh();
  const socket = Socket.latest;
  socket.admit();
  change();
  await Promise.resolve();
  assert.deepEqual(changes(socket), [], 'neither from the queue nor before the account check');
  assert.deepEqual(late, ['unavailable', 'unavailable', 'unavailable', 'unavailable'], 'refused at once');
  checkedPhoneSession.value = true;
  change();
  assert.deepEqual(changes(socket).map((frame) => frame.method), ['messages.edit', 'messages.delete']);
  socket.close();
});

// ------------------------------------------------------------------ the account behind the connection

const OWNER = { kind: 'device', capabilities: ['chat'], secure: true, allowedMethods: ['messages.send'] };
const PERSON = { ...OWNER, kind: 'person' };
const named = (id: string) => ({ ...PERSON, person: { id, name: id, title: '', scopes: {} } });
let who: Reply = { result: OWNER };
let holdSends = false;

/** The PC: one stored message per send, an account by `who`, and empty lists. */
function pc(frame: Frame): Reply | undefined {
  switch (frame.method) {
    case 'session.info': return who;
    case 'system.info': return { result: { version: '0.3.26', deviceId: 'pc_home' } };
    case 'settings.get': return { result: {} };
    case 'ui.state': return { result: { drafts: {} } };
    case 'ui.saveDraft': case 'events.subscribe': case 'events.unsubscribe': return { result: { ok: true } };
    case 'messages.send': return holdSends ? undefined : { result: { ...frame.params, id: `msg_${frame.id}`, seq: frame.id, authorId: 'human', authorKind: 'human' } };
    default: return { result: [] };
  }
}

async function settle(): Promise<void> {
  for (let i = 0; i < 40; i++) await new Promise<void>((resolve) => setImmediate(resolve));
}

/** A fresh socket of this page, its Hello with the stored token, and loadAll's account check behind it. */
async function connect(): Promise<Socket> {
  await settle();
  if (rpc.status.peek() === 'open') Socket.latest.close();
  rpc.refresh();
  const socket = Socket.latest;
  socket.onopen?.();
  await settle();
  return socket;
}

/** A page with nothing unsent on a device that holds `account`'s data. */
function page(account: string | null, token = 'token-a'): void {
  Socket.pc = pc;
  holdSends = false;
  forgetMemory();
  disk.clear();
  kept.clear();
  kept.set('wf.token', token);
  if (account) kept.set('wf.account', account);
}

const write = (conversationId: string, body: string) => {
  updateDraft(conversationId, { text: body });
  return sendDraft({ conversationId, body, level: 'normal', mentions: () => [] });
};
const onDevice = (): string => JSON.stringify([[...disk], [...kept]]);
let wired = false;
function wire(): void {
  if (!wired) rpc.onOpen(() => { void loadAll(); });
  wired = true;
}

test('a send under way when the connection breaks goes again for the same account, once and with its clientId', async () => {
  wire();
  page('owner');
  who = { result: OWNER };
  const first = await connect();
  holdSends = true;
  const sending = write('ch_same', 'same account text');
  const [out] = first.sends();
  first.close();
  assert.equal(await sending, false);
  await settle();
  assert.match(onDevice(), /same account text/, 'positive control: the line waits on the device');
  holdSends = false;
  const second = await connect();
  assert.deepEqual(second.sends().map((frame) => frame.params?.clientId), [out.params?.clientId]);
  assert.equal(pendingSends.peek().length, 0);
});

test('the account changes while a send is under way and the connection breaks: nothing of it reaches the new account', async () => {
  wire();
  page('owner');
  who = { result: OWNER };
  const first = await connect();
  holdSends = true;
  const sending = write('ch_switch', 'old account text');
  assert.equal(first.sends().length, 1, 'it went out to the old account');
  first.close();
  assert.equal(await sending, false);
  await settle();
  assert.match(onDevice(), /old account text/, 'positive control: the line waits on the device');
  holdSends = false;
  who = { result: named('per_b') };
  const second = await connect();
  assert.equal(checkedPhoneSession.value, true);
  assert.equal(kept.get('wf.account'), 'person:per_b');
  flushAllDrafts();
  await settle();
  assert.doesNotMatch(JSON.stringify(second.frames), /old account text/, 'neither as a message nor as a draft');
  assert.doesNotMatch(onDevice(), /old account text/);
  assert.equal(pendingSends.peek().length, 0);
});

test('the account changes on the open connection: the late failure of a send under way leaves nothing behind', async () => {
  wire();
  page('owner');
  who = { result: OWNER };
  const socket = await connect();
  holdSends = true;
  const sending = write('ch_live', 'late failure text');
  const [out] = socket.sends();
  who = { result: named('per_c') };
  rpc.refresh(); // the probe's session.info, then everything is loaded again
  await settle();
  assert.equal(kept.get('wf.account'), 'person:per_c');
  socket.reply(out, { error: { code: 'unavailable', message: 'late' } });
  assert.equal(await sending, false);
  flushAllDrafts();
  await settle();
  assert.equal(socket.sends().length, 1, 'never sent again');
  assert.equal(pendingSends.peek().length, 0);
  assert.equal(draftFor('ch_live').peek().text, '');
  assert.doesNotMatch(onDevice(), /late failure text/);
});

const UNNAMED: Array<[string, Reply]> = [
  ['session.info is unknown to the PC', { error: { code: 'not_found', message: 'Unknown method.' } }],
  ['session.info answers no session', { result: {} }],
  ['a person without an id', { result: PERSON }],
];
for (const [title, reply] of UNNAMED) {
  test(`an older PC names no account (${title}): sends and drafts go, the old data is wiped, nothing is kept here`, async () => {
    wire();
    page('person:per_old');
    disk.set('offline', { drafts: { ch: 'old copy text' } });
    disk.set('chat-out:old', { body: 'old outbox text' });
    kept.set('wf.draft.old', '"old widget text"');
    who = reply;
    const first = await connect();
    assert.equal(checkedPhoneSession.value, true, 'the connection is usable');
    assert.equal(loadError.value, null);
    assert.equal(offlineNeedsNewerPC(), true);
    assert.equal(offlineStorageReady(localStorage), false);
    assert.doesNotMatch(onDevice(), /old (copy|outbox|widget) text/);
    assert.deepEqual([...kept.keys()].sort(), ['wf.account', 'wf.token']);
    assert.doesNotMatch(kept.get('wf.account')!, /token-a/, 'a fingerprint, never the token');

    assert.equal(await write('ch_now', 'sent at once'), true);
    updateDraft('ch_draft', { text: 'saved on the PC' });
    flushAllDrafts();
    await settle();
    assert.equal(first.sends().length, 1);
    assert.ok(first.frames.some((frame) => frame.method === 'ui.saveDraft' && frame.params?.text === 'saved on the PC'));

    first.close();
    assert.equal(await write('ch_wait', 'waits in memory'), false);
    await settle();
    assert.equal(pendingSends.peek().length, 1, 'it waits with its clock');
    assert.equal(disk.size, 0);
    assert.doesNotMatch(onDevice(), /waits in memory|saved on the PC|sent at once/);
    const second = await connect();
    assert.deepEqual(second.sends().map((frame) => frame.params?.body), ['waits in memory'], 'the same token: it goes, once');

    second.close();
    assert.equal(await write('ch_other', 'of the first token'), false);
    kept.set('wf.token', 'token-b'); // as the iPhone shell stores a new pairing: without the wipe mark
    const third = await connect();
    flushAllDrafts();
    await settle();
    assert.equal(checkedPhoneSession.value, true);
    assert.doesNotMatch(JSON.stringify(third.frames), /of the first token/, 'another token is another account');
    assert.equal(pendingSends.peek().length, 0);
  });
}

test('a passing fault on the PC is no older PC: nothing is wiped and nothing goes until it names the account', async () => {
  wire();
  page('owner');
  who = { result: OWNER };
  await connect();
  disk.set('chat-out:mine', { body: 'still mine' });
  who = { error: { code: 'internal', message: 'Something went wrong.' } };
  const socket = await connect();
  assert.equal(checkedPhoneSession.value, false);
  assert.equal(session.peek()?.kind, 'device', 'the last answer stays');
  assert.equal(kept.get('wf.account'), 'owner');
  assert.match(onDevice(), /still mine/);
  assert.equal(await write('ch_fault', 'after the fault'), false);
  assert.equal(socket.sends().length, 0);
  who = { result: OWNER };
  mock.timers.tick(5_000); // loadAll asks again by itself
  await settle();
  assert.deepEqual(Socket.latest.sends().map((frame) => frame.params?.body), ['after the fault']);
});
