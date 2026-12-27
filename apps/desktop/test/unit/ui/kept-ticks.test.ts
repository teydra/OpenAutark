// A confirmed line stays confirmed (25.12.2026): the ticks a device has shown are there at once after a reload, or when the app
// was closed and opened again, also while no PC answers (lib/kept-ticks.ts, chat/line-receipts.ts).
// The page is the module's memory, the device's storage a small IndexedDB that outlives it. Every single draw is recorded: one
// tick shown for a moment is the fault itself.
import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { h, options, render } from 'preact';
import { signal } from '@preact/signals';
import type { Member, Message } from '../../../src/shared/model/chat.ts';
import { newId } from '../../../src/shared/ids.ts';
import { Node, tinyDocument } from '../../helpers/dom-node.ts';

// ---- the device's storage
const disk = new Map<string, unknown>();
let puts = 0;
/** How long the storage takes to open; `full`: it takes no row. */
let opens: Promise<void> = Promise.resolve();
let full = false;
type Range = { from: string; to: string };
type Request = { result?: unknown; onsuccess?: () => void; onupgradeneeded?: () => void };
/** The transactions that have not ended yet. */
const busy = new Set<object>();
function transaction() {
  const tx: { oncomplete?: () => void; onabort?: () => void; objectStore?: unknown } = {};
  busy.add(tx);
  let running = 0;
  const ask = (run: (again: () => void) => unknown): Request => {
    const request: Request = {};
    const go = () => {
      running += 1;
      queueMicrotask(() => {
        request.result = run(go);
        request.onsuccess?.();
        running -= 1;
        setImmediate(() => { if (!running && busy.delete(tx)) { if (full) tx.onabort?.(); else tx.oncomplete?.(); } });
      });
    };
    go();
    return request;
  };
  const keys = (range: Range) => [...disk.keys()].filter((key) => key >= range.from && key <= range.to).sort();
  tx.objectStore = () => ({
    get: (key: string) => ask(() => disk.get(key)),
    getAllKeys: (range: Range) => ask(() => keys(range)),
    getAll: (range: Range) => ask(() => keys(range).map((key) => structuredClone(disk.get(key)))),
    put: (value: unknown, key: string) => ask(() => { puts += 1; if (!full) disk.set(key, structuredClone(value)); }),
    delete: (key: string) => ask(() => { disk.delete(key); }),
    openCursor: (range: Range) => {
      const left = keys(range);
      return ask((again) => {
        const key = left.shift();
        return key === undefined ? null : { value: disk.get(key), delete: () => disk.delete(key), continue: again };
      });
    },
  });
  return tx;
}
/** The device's storage as one page reaches it: a page keeps its connection open (pwa/idb.ts), a page opened again makes its own. */
const storage = () => ({ open: () => { const request: Request = { result: { transaction, close: () => undefined } }; void opens.then(() => request.onsuccess?.()); return request; } });
Object.assign(globalThis, {
  document: tinyDocument,
  IDBKeyRange: { bound: (from: string, to: string): Range => ({ from, to }) },
  indexedDB: storage(),
});
options.requestAnimationFrame = (run: () => void) => { setTimeout(run, 0); };

const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const { session } = await import('../../../src/ui/lib/session.ts');
const { dropMessage, forgetChat, messagesFor } = await import('../../../src/ui/lib/chat-lines.ts');
const { removeChat, upsertChat } = await import('../../../src/ui/lib/store.ts');
const { CHATS_KEEP, LINES_KEEP, READ_WAIT_MS, TICK_AGE_MS, forgetTicks, keepTicks, keptTick, readTicks, ticksRead, useTickStore } = await import('../../../src/ui/lib/kept-ticks.ts');
const { useLineTicks } = await import('../../../src/ui/chat/line-receipts.ts');
const { idbCopyStore, restoreDeviceCopy } = await import('../../../src/ui/pwa/device-copy.ts');

// ---- the chat
const line = (over: Partial<Message> = {}): Message => ({
  id: 'msg_1', conversationId: 'ch_1', authorId: 'human', authorKind: 'human', body: 'hello', kind: 'text',
  state: 'final', priority: 'normal', silent: false, meta: {}, createdAt: 30, seq: 5, mentions: [], attachments: [], ...over,
});
const member = (memberId: string, over: Partial<Member> = {}): Member => ({ conversationId: 'ch_1', memberId, kind: 'agent', role: 'member', readSeq: 0, joinedAt: 0, ...over });
type Answer = Record<string, { on: string[]; members: string[]; seen?: string[] }>;
const confirmed: Answer = { msg_1: { on: ['PC'], members: ['ag_1'] } };
const never = () => new Promise<Answer>(() => undefined);
/** What the PC says to sync.receipts, and how often it was asked. */
let pc: () => Promise<Answer>;
let asked = 0;
const seenListeners = new Set<() => void>();
Object.assign(rpc, {
  call: () => { asked += 1; return pc(); },
  on: (_: string, listener: () => void) => { seenListeners.add(listener); return () => seenListeners.delete(listener); },
});

/** Everything is drawn and written: 40 ms, and on a busy PC as long as the storage still works through its queue. */
const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 40));
  for (let idle = 0; idle < 5; idle = busy.size ? 0 : idle + 1) await new Promise(setImmediate);
};
const openedPages: Array<() => void> = [];
/** The page is gone and comes back: nothing of its memory is left, the device's storage is. */
function pageAgain(): void { for (const close of openedPages.splice(0)) close(); Object.assign(globalThis, { indexedDB: storage() }); useTickStore(); void readTicks(); }

/** Opens the chat: every draw's ticks of each line, in order. */
function openChat(lines: Message[] = [line()], members: Member[] = [member('ag_1')], here: (id: string) => boolean = () => false) {
  const shown = signal({ lines, members });
  const draws: Array<Record<string, string | undefined>> = [];
  const root = new Node('main');
  const List = () => {
    const now = shown.value;
    const ticks = useLineTicks('ch_1', now.lines, now.members, here);
    draws.push(Object.fromEntries(now.lines.map((one) => [one.id, ticks.get(one.id)])));
    return null;
  };
  render(h(List, {}), root as never);
  const close = () => render(null, root as never);
  openedPages.push(close);
  return {
    shown, close,
    /** The different things one line showed, one after another. */
    ticksOf: (id = 'msg_1') => draws.map((draw) => draw[id]).filter((tick, index, all) => index === 0 || tick !== all[index - 1]),
    now: (id = 'msg_1') => draws.at(-1)![id],
  };
}

beforeEach(() => {
  disk.clear(); puts = 0; asked = 0; full = false; opens = Promise.resolve();
  pc = async () => confirmed;
  session.value = { kind: 'owner' } as never;
  rpc.refused.value = null;
  pageAgain();
});
afterEach(() => { for (const close of openedPages.splice(0)) close(); mock.timers.reset(); });

// ---- what the person sees
for (const [what, answer, tick] of [
  ['two ticks', confirmed, 'delivered'],
  ['bold ticks', { msg_1: { on: ['PC'], members: ['ag_1'], seen: ['ag_1'] } }, 'seen'],
] as Array<[string, Answer, string]>) {
  test(`${what} once shown are there in the first draw after the app was closed and opened again, while no PC answers`, async () => {
    const here = () => true;
    pc = async () => answer;
    const first = openChat([line({ seq: 99 })], undefined, here);
    await settle();
    assert.deepEqual(first.ticksOf().at(-1), tick, 'the PC confirmed it');

    pageAgain();
    await readTicks(); // the lines come back after it (device-copy.ts, tested below)
    pc = never;
    const second = openChat([line({ seq: 99 })], undefined, here);
    await settle();
    assert.deepEqual(second.ticksOf(), [tick], 'not one tick first');
  });
}

test('the same without a connection, with a refused call and before the session is known: what is kept shows', async () => {
  openChat();
  await settle();
  for (const [why, set] of [
    ['the call fails', () => { pc = () => Promise.reject(new Error('unavailable')); }],
    ['may not ask', () => { session.value = { kind: 'device', allowedMethods: [] } as never; }],
  ] as Array<[string, () => void]>) {
    pageAgain();
    await readTicks();
    set();
    const chat = openChat();
    await settle();
    assert.deepEqual(chat.ticksOf(), ['delivered'], why);
  }
  asked = 0;
  pc = async () => ({});
  session.value = { kind: 'owner' } as never;
  await settle();
  assert.equal(asked, 1, 'the session came after the chat was drawn: the PC is asked then');
});

test('opening the chat again on the same page shows them at once too', async () => {
  const first = openChat();
  await settle();
  first.close();
  pc = never;
  assert.deepEqual(openChat().ticksOf(), ['delivered']);
});

test('nothing is shown as confirmed that no device confirmed', async () => {
  pc = async () => ({ msg_1: { on: [], members: [] } });
  const lines = [line(), line({ id: 'msg_2', state: 'sending' as never }), line({ id: 'msg_3', authorId: 'ag_1', authorKind: 'agent' })];
  for (const round of ['first', 'opened again']) {
    const chat = openChat(lines);
    await settle();
    assert.equal(chat.now('msg_1'), 'sent', `${round}: one tick`);
    assert.deepEqual([chat.ticksOf('msg_2'), chat.ticksOf('msg_3')], [[undefined], [undefined]], `${round}: on its way, and another author's`);
    pageAgain();
    await readTicks();
  }
  assert.equal(puts, 0, 'one tick is never kept');
});

test('a group that got a new member keeps the two ticks of the lines before it, and a new line waits for it', async () => {
  openChat();
  await settle();
  pageAgain();
  await readTicks();
  pc = async () => ({ ...confirmed, msg_2: { on: ['PC'], members: ['ag_1'] } });
  const chat = openChat([line(), line({ id: 'msg_2' })], [member('ag_1'), member('ag_late')]);
  await settle();
  assert.deepEqual(chat.ticksOf('msg_1'), ['delivered']);
  assert.equal(chat.now('msg_2'), 'sent');
});

test('an edited line has to be confirmed again: neither the kept tick nor an answer to the text before it counts', async () => {
  const chat = openChat();
  await settle();
  assert.equal(chat.now(), 'delivered');
  let late: (answer: Answer) => void = () => undefined;
  pc = () => new Promise((resolve) => { late = resolve; });
  for (const seen of seenListeners) seen(); // asked about the text before the edit
  await new Promise((resolve) => setTimeout(resolve, 340));
  const before = late;
  chat.shown.value = { ...chat.shown.value, lines: [line({ editedAt: 7 })] };
  await settle();
  before(confirmed);
  await settle();
  assert.equal(chat.now(), 'sent');
  assert.notEqual(late, before, 'the edit asks again');
  late(confirmed);
  await settle();
  assert.equal(chat.now(), 'delivered');
  assert.deepEqual((disk.get('ticks:ch_1') as { ticks: unknown }).ticks, [['msg_1@7', 1, 30]], 'only the newest version is kept, with the time of the line');
  chat.shown.value = { ...chat.shown.value, lines: [line({ editedAt: 7, body: 'hello', seq: 80 })] };
  await settle();
  assert.equal(chat.now(), 'delivered', 'any other change of the line keeps its tick');
});

test('a PC that knows less later (a device paired anew) takes no tick back, and drawing again writes nothing', async () => {
  const chat = openChat();
  await settle();
  assert.equal(puts, 1);
  pc = async () => ({ msg_1: { on: [], members: [] } });
  for (const seen of seenListeners) seen();
  await new Promise((resolve) => setTimeout(resolve, 340));
  chat.shown.value = { ...chat.shown.value };
  await settle();
  assert.deepEqual(chat.ticksOf().at(-1), 'delivered');
  assert.equal(puts, 1);
});

// ---- the storage
test('storage that answers late: no tick is drawn until it is known, never one tick first', async () => {
  openChat();
  await settle();
  let open: () => void = () => undefined;
  opens = new Promise((resolve) => { open = resolve; });
  pageAgain();
  pc = never;
  const chat = openChat();
  await settle();
  assert.deepEqual(chat.ticksOf(), [undefined]);
  open();
  await settle();
  assert.deepEqual(chat.ticksOf(), [undefined, 'delivered']);
});

test('silent storage holds nothing up for longer than READ_WAIT_MS; what it brings later still counts', async (t) => {
  disk.set('ticks:ch_1', { at: Date.now(), ticks: [['msg_1', 1, 30]] });
  let open: () => void = () => undefined;
  opens = new Promise((resolve) => { open = resolve; });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  pageAgain();
  let read = false;
  void readTicks().then(() => { read = true; });
  t.mock.timers.tick(READ_WAIT_MS - 1);
  await new Promise(setImmediate);
  assert.equal(read, false);
  t.mock.timers.tick(1);
  await new Promise(setImmediate);
  assert.deepEqual([read, ticksRead.peek(), keptTick('ch_1', 'msg_1')], [true, 1, undefined]);
  open();
  for (let turn = 0; turn < 5; turn++) await new Promise(setImmediate);
  assert.deepEqual([ticksRead.peek(), keptTick('ch_1', 'msg_1')], [2, 'delivered'], 'and what shows is drawn again');
});

test('a tick that rose before the storage was read is written over it without losing what it held', async () => {
  disk.set('ticks:ch_1', { at: Date.now(), ticks: [['msg_1', 2, 10], ['msg_2', 1, 20], ['msg_3', 1, 30]] });
  pageAgain();
  assert.equal(ticksRead.peek(), 0, 'not read yet');
  keepTicks('ch_1', [['msg_1', 'delivered', 10], ['msg_2', 'seen', 20], ['msg_3@9', 'delivered', 30]]);
  await settle();
  assert.deepEqual((disk.get('ticks:ch_1') as { ticks: Array<[string, number, number]> }).ticks.sort((a, b) => a[2] - b[2]), [['msg_1', 2, 10], ['msg_2', 2, 20], ['msg_3@9', 1, 30]]);
});

test('it stays small: the newest lines of a chat, the chats with the newest ticks, nothing older than TICK_AGE_MS', async () => {
  const id = (index: number) => `msg_${String(index).padStart(5, '0')}`;
  await readTicks();
  keepTicks('ch_0', Array.from({ length: LINES_KEEP + 30 }, (_, index) => [id(index), 'delivered', index] as const), 1_000);
  assert.deepEqual([keptTick('ch_0', id(29)), keptTick('ch_0', id(30)), keptTick('ch_0', id(LINES_KEEP + 29))], [undefined, 'delivered', 'delivered']);
  await settle();
  const before = puts;
  keepTicks('ch_0', [[id(3), 'delivered', 3]], 1_001);
  await settle();
  assert.equal(puts, before, 'a line older than all that is kept writes nothing');
  for (let chat = 1; chat <= CHATS_KEEP; chat++) keepTicks(`ch_${chat}`, [[id(chat), 'seen', chat]], 1_000 + chat);
  await settle();
  assert.equal([...disk.keys()].filter((key) => key.startsWith('ticks:')).length, CHATS_KEEP);
  assert.equal(disk.has('ticks:ch_0'), false, 'the chat whose ticks rose longest ago went');

  pageAgain();
  disk.set('ticks:broken', { at: 'yesterday', ticks: {} });
  useTickStore();
  await readTicks(1_000 + TICK_AGE_MS + 10); // chats 1 to 9 are too old by now
  await settle();
  assert.deepEqual([keptTick('ch_9', id(9)), keptTick('ch_10', id(10))], [undefined, 'seen']);
  assert.deepEqual([disk.has('ticks:ch_9'), disk.has('ticks:broken'), disk.has('ticks:ch_10')], [false, false, true]);
});

/** The id of a line the page did not send itself – a reply from a notification or a bubble (runtime/chat/message-repo.ts messageIdFor). */
const hashedId = (from: string) => `msg_${createHash('sha256').update(from).digest('hex').slice(0, 32)}`;

test('the newest lines are kept by their own time, not by their id: a reply from a notification has an id that says nothing about it', async () => {
  const replies = Array.from({ length: LINES_KEEP }, (_, index) => hashedId(`reply ${index}`));
  const kept = (...ids: string[]) => ids.map((id) => keptTick('ch_1', id));
  await readTicks();
  keepTicks('ch_1', replies.map((id, index) => [id, 'delivered', 1_000 + index] as const));
  const sent = newId('msg');
  keepTicks('ch_1', [[sent, 'delivered', 5_000]]);
  assert.deepEqual(kept(sent, replies[0]!, replies[1]!), ['delivered', undefined, 'delivered'], 'a new line takes the place of the oldest');
  const older = hashedId('an older page of the chat');
  keepTicks('ch_1', [[older, 'delivered', 10]]);
  assert.deepEqual(kept(older, replies[1]!, sent), [undefined, 'delivered', 'delivered'], 'an old line that is shown again pushes no newer one out');
  await settle();
  pageAgain();
  await readTicks();
  const next = newId('msg');
  keepTicks('ch_1', [[next, 'seen', 6_000]]);
  assert.deepEqual(kept(next, sent, replies[1]!, replies[2]!), ['seen', 'delivered', undefined, 'delivered'], 'the same after the page was loaded again');
});

test('at the very most it is under 2 MB', () => {
  const now = Date.now(); // the longest there is: a hashed id, edited
  const row = { at: now, ticks: Array.from({ length: LINES_KEEP }, (_, index) => [`${hashedId(String(index))}@${now}`, 2, now]) };
  assert.ok(JSON.stringify(row).length * CHATS_KEEP < 2 * 1024 * 1024, `${JSON.stringify(row).length} bytes a full chat`);
});

test('a removed line and a chat that is gone leave nothing behind', async () => {
  await readTicks();
  keepTicks('ch_1', [['msg_1', 'delivered', 1], ['msg_2@4', 'seen', 2]]);
  keepTicks('ch_2', [['msg_3', 'delivered', 3]]);
  await settle();
  dropMessage('ch_1', 'msg_2');
  forgetChat('ch_2');
  await settle();
  assert.deepEqual([...disk.keys()], ['ticks:ch_1']);
  assert.deepEqual((disk.get('ticks:ch_1') as { ticks: unknown }).ticks, [['msg_1', 1, 1]]);
  dropMessage('ch_1', 'msg_1');
  await settle();
  assert.deepEqual([...disk.keys()], []);
});

test('the chat list that comes after the open chat was drawn takes no tick; only the chat\'s removal does', async () => {
  const row = (chatRef: string) => ({ id: 'ch_1', chatRef, members: [] }) as unknown as Parameters<typeof upsertChat>[0];
  await readTicks();
  keepTicks('ch_1', [['msg_1', 'seen', 1]]);
  await settle();
  pageAgain();
  await readTicks();
  messagesFor('ch_1'); // the open chat stands before the list is in
  try {
    upsertChat(row('ref:one'), false, 'live');
    await settle();
    assert.equal(keptTick('ch_1', 'msg_1'), 'seen', 'the first list after a reload');
    upsertChat(row('ref:two'), false, 'live');
    await settle();
    assert.equal(keptTick('ch_1', 'msg_1'), 'seen', 'a tick belongs to its line, whatever the number names now');
    assert.deepEqual([...disk.keys()], ['ticks:ch_1']);
  } finally { removeChat('ch_1', 'ref:two'); }
  await settle();
  assert.deepEqual([...disk.keys()], [], 'the chat is gone');
});

test('full storage breaks nothing: the page still knows it', async () => {
  full = true;
  const chat = openChat();
  await settle();
  chat.close();
  pc = never;
  assert.deepEqual(openChat().ticksOf(), ['delivered']);
});

// ---- a removed device, and the start
test('4403: a removed device forgets the ticks with everything else and keeps none until a PC answers again', async () => {
  const chat = openChat();
  await settle();
  disk.set('ticks:ch_9', { at: 1, ticks: [['msg_9', 1, 1]] });
  rpc.refused.value = 4403;
  await idbCopyStore.forget(); // the one 4403 handler of device-copy.ts calls it
  assert.deepEqual([[...disk.keys()], keptTick('ch_1', 'msg_1')], [[], undefined]);
  chat.shown.value = { ...chat.shown.value }; // the chat may still be drawn from what the PC said before
  await settle();
  assert.deepEqual([...disk.keys()], []);
  rpc.refused.value = null;
  keepTicks('ch_1', [['msg_1', 'delivered', 1]]);
  await settle();
  assert.deepEqual([...disk.keys()], ['ticks:ch_1']);
});

test('4403 while the storage is still being read, or a row waits to be written: neither comes back', async () => {
  disk.set('ticks:ch_1', { at: Date.now(), ticks: [['msg_1', 1, 30]] });
  pageAgain();
  assert.equal(ticksRead.peek(), 0, 'not read yet');
  keepTicks('ch_2', [['msg_2', 'delivered', 2]]);
  await forgetTicks();
  await settle();
  assert.deepEqual([keptTick('ch_1', 'msg_1'), keptTick('ch_2', 'msg_2'), [...disk.keys()]], [undefined, undefined, []]);
});

test('at the start the kept ticks are read before the lines come back – in a phone app and in a browser', async () => {
  disk.set('ticks:ch_1', { at: Date.now(), ticks: [['msg_1', 1, 30]] });
  const store = { ...idbCopyStore, readApp: async () => null, readChats: async () => [] };
  let known: string | undefined;
  pageAgain();
  await restoreDeviceCopy(store, { start: async () => { known = keptTick('ch_1', 'msg_1'); return 1; } } as never);
  assert.equal(known, 'delivered', 'before the units are put into the page');
  pageAgain();
  await restoreDeviceCopy(store, undefined);
  assert.equal(keptTick('ch_1', 'msg_1'), 'delivered');
});
