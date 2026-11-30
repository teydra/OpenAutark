// The receiver says what it could not take (devices/sync/receipts.ts and rows.ts, Einfach-Runde 2, point 8):
// - 25.11. 15:42: 85 messages "its chat is not here" were dropped with {ok: true} and never sent again – now the answer
//   names them, the sender opens them again, and they arrive at the next catch-up, after their chat;
// - 27.11.: the same batch of 27 or 44 rows was sent 276 times, the link dying each time – now the next batch is halved
//   after each break, down to one row, and the row that kills the link is named once and left out; the rest arrives;
// - an older PC's answer without `refused` counts as everything taken. Two in-memory PCs on the fake mesh.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { agent } from '../chat/harness.ts';
import { Receipts, REOPEN } from '../../../src/runtime/devices/sync/receipts.ts';
import type { Item } from '../../../src/runtime/devices/sync/rows.ts';
import { readRow, TABLE } from '../../../src/runtime/devices/sync/tables.ts';
import { link, makePc, Net, settle, type Pc } from './sync-net.ts';

const logsOf = (pc: Pc) => {
  const lines: Array<{ level: string; message: string; data?: Record<string, unknown> }> = [];
  for (const level of ['info', 'warn'] as const) pc.h.services.log[level] = (message: string, data?: Record<string, unknown>) => { lines.push({ level, message, data }); };
  return lines;
};

/** Wraps `pc`'s sync.rows handler: `change` sees each batch first (and may throw like a dying link). */
function intercept(pc: Pc, change: (items: Item[]) => Item[]) {
  const original = pc.handlers.get('sync.rows')!;
  pc.handlers.set('sync.rows', (params, from) => {
    const batch = params as { items?: Item[] };
    return original(batch.items ? { ...batch, items: change(batch.items) } : params, from);
  });
  return () => pc.handlers.set('sync.rows', original);
}

function pair() {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  link(a, b);
  for (const pc of [a, b]) pc.h.org.add(agent('ag_mara', 'Mara', { deviceId: 'dev_a' }));
  return { net, a, b };
}

test('point 8, 25.11.: a message that came before its chat is refused, opened again, and arrives after the chat', async () => {
  const { net, a, b } = pair();
  const logs = logsOf(b);
  net.up = false; // made while the link is down: owed to the next catch-up
  const chat = a.h.chats.create({ agentIds: ['ag_mara'], createdBy: 'human' });
  const sent = a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'Before its chat' });
  await settle();
  net.up = true;
  const withoutChat = intercept(b, (items) => items.filter((item) => item.t !== 'conversations')); // its chat row lost on the way
  const cursor = a.h.clock.now(); // linkUps moves the cursor to the run's start
  assert.equal(await a.sync.catchUp('dev_b', undefined), true);
  assert.equal(b.h.chats.message(sent.id), undefined, 'refused there: its chat is not here');
  assert.ok(logs.some((line) => line.level === 'info' && line.message === 'synced row refused, it comes again'), 'a wait, no warning');
  withoutChat();

  // The chat comes meanwhile (here: straight from A); A's next catch-up from the moved cursor brings the message again.
  const conversations = TABLE.get('conversations')!;
  await b.handlers.get('sync.rows')!({ items: [{ t: 'conversations', id: chat.id, at: a.stamps.get(`conversations/${chat.id}`)!.at, row: readRow(a.h.services, conversations, chat.id, 'dev_a') }] }, 'dev_a');
  assert.ok(b.h.chats.get(chat.id), 'the chat is there now');
  net.calls.length = 0;
  assert.equal(await a.sync.catchUp('dev_b', cursor), true);
  assert.equal(b.h.chats.message(sent.id)?.body, 'Before its chat', 'not lost: it arrived after its chat');
  const resent = net.calls.flatMap((call) => ((call.params as { items?: Item[] }).items ?? []).map((item) => item.t));
  assert.deepEqual(resent, ['messages'], 'only the refused row went again');
});

test('point 8, 27.11.: a batch that kills the link shrinks to the one row that does it; that row is named once and the rest arrives', async () => {
  const { net, a, b } = pair();
  const chat = a.h.chats.create({ agentIds: ['ag_mara'], createdBy: 'human' });
  await settle();
  a.h.clock.advance(10);
  const cursor = a.h.clock.now();
  a.h.clock.advance(10);
  net.up = false;
  const ids = Array.from({ length: 40 }, (_, index) => a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: `line ${index}` }).id);
  await settle();
  const poison = ids[29];
  const logs = logsOf(a);
  const sizes: number[] = [];
  intercept(b, (items) => {
    if (!items.some((item) => item.id === poison)) return items;
    sizes.push(items.length);
    net.up = false; // the link dies with this batch
    throw new WorkforceError('unavailable', 'The link closed.');
  });
  for (let run = 0; run < 20; run++) { net.up = true; if (await a.sync.catchUp('dev_b', cursor)) break; }
  const there = new Set(b.h.chats.messages(chat.id).map((message) => message.id));
  assert.deepEqual(ids.filter((id) => !there.has(id)), [poison], 'every other line arrived');
  assert.ok(sizes.length <= 9, `it shrank instead of looping: ${sizes.join(' → ')}`);
  assert.ok(sizes.every((size, index) => index === 0 || size <= sizes[index - 1]) && sizes.at(-1) === 1 && sizes.at(-2) === 1, sizes.join(' → '));
  assert.deepEqual(logs.filter((line) => line.message === 'sync row breaks the link').map((line) => line.data), [{ peer: 'dev_b', table: 'messages', id: poison }], 'named once, with its table and key');
  const tries = sizes.length;
  net.up = true;
  assert.equal(await a.sync.catchUp('dev_b', cursor), true, 'left out from now on');
  assert.equal(sizes.length, tries);
});

test('point 8: the receipts – an older PC\'s answer takes all, a refusal opens a row again at most REOPEN times, a confirmed row is not sent again', () => {
  const stored = new Map<string, { at: number; h: string }>([['messages/m1', { at: 5, h: 'x' }]]);
  const touched: Array<[string, number | undefined]> = [];
  const warned: string[] = [];
  const s = { db: undefined as never, clock: { now: () => 100 }, log: { debug() {}, info() {}, warn: (message: string) => { warned.push(message); }, error() {} } };
  const stamps = { get: (key: string) => stored.get(key), set: (key: string, _stamp: unknown, storedAt?: number) => { touched.push([key, storedAt]); } };
  const receipts = new Receipts(s as never, stamps as never);
  const m1: Item = { t: 'messages', id: 'm1', at: 5, row: { id: 'm1' } };
  const m2: Item = { t: 'messages', id: 'm2', at: 6, row: { id: 'm2' } };
  receipts.from('dev_b', 50);
  assert.equal(receipts.took('dev_b', [m1, m2], { ok: true, applied: 2 }), 0, 'no refused field: all taken');
  assert.deepEqual(receipts.batches('dev_b', [m1, m2]), [], 'confirmed rows are not sent again for this cursor');
  receipts.from('dev_b', 60);
  assert.deepEqual(receipts.batches('dev_b', [m1, m2]).flat().map((item) => item.id), ['m1', 'm2'], 'another cursor: the notes are void');
  for (let i = 0; i < REOPEN + 2; i++) receipts.took('dev_b', [m1], { ok: true, applied: 0, refused: ['messages/m1'] });
  assert.deepEqual(touched, Array.from({ length: REOPEN }, () => ['messages/m1', 101]), 'stored anew after now, REOPEN times');
  assert.deepEqual(warned, ['sync row refused for good'], 'then named once');
});
