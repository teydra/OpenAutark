// A confirmed line stays confirmed (25.12.2026): the ticks a device has shown are there at once after a reload, or when the app
// was closed and opened again, also while no PC answers (lib/kept-ticks.ts, chat/line-receipts.ts).
// The page is the module's memory, the device's storage a small IndexedDB that outlives it. Every single draw is recorded: one
// tick shown for a moment is the fault itself.
import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { h, options, render } from 'preact';
import { signal } from '@preact/signals';
import type { Member, Message } from '../../../src/shared/model/chat.ts';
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
