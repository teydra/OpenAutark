// The person's ring, stored once (rebuild tasks P8, 30.11.2026; src/runtime/tasks/watch.ts ring, tasks/timers.ts settleRing):
// a ring is due when a to-do's time is reached and the row says it has not rung (ledger.ringedAt – no mark of a PC's own);
// the stamp goes on the row before the push, so a ring never fires twice and one that could not be stamped comes at the
// next pass – never lost; a time set more than a minute in the past has passed already and does not ring; a PC that comes
// back waits for the sync before it rings what came due while it was away; two PCs of one company ring each to-do once,
// whichever of them rings it.
// Owns: these assertions only. Never: real timers, network or engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { SETTLE_MS } from '../../../src/runtime/schedules/scheduler.ts';
import { watchAwayFrom } from '../../../src/runtime/devices/sync/home.ts';
import { harness } from '../chat/harness.ts';
import { link, makePc, Net, settle, type Pc } from '../devices/sync-net.ts';

const M = 60_000;
const H = 60 * M;

type Watcher = { ring(): number; start(): () => void };
const watcherOf = (h: { ownership: unknown }) => h.ownership as Watcher;
const rings = (h: { notified: Array<{ kind: string; title: string; taskId?: string }> }, taskId?: string) => h.notified.filter((note) => note.kind === 'todo' && note.title.startsWith('Due: ') && (taskId === undefined || note.taskId === taskId)).length;

test('a ring is due when its time is reached and it has not rung: once, stamped on the row, no mark of the PC\'s own', () => {
  const h = harness();
  const watcher = watcherOf(h);
  const todo = h.tasks.create({ title: 'Zahnarzt anrufen', assigneeKind: 'human', createdBy: 'ag_ida', at: h.clock.now() + H });
  assert.equal(watcher.ring(), 0, 'its time is ahead');
  h.clock.advance(H);
  assert.equal(watcher.ring(), 1, 'its time is reached');
  assert.equal(h.tasks.get(todo.id)!.ledger.ringedAt, todo.at, 'the row says it rang');
  assert.equal(watcher.ring(), 0, 'once');
  assert.equal(h.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM kv WHERE ns = 'tasks' AND key = 'ringsTo'")?.n, 0, 'no mark of the PC\'s own');
  h.tasks.snooze(todo.id, h.clock.now() + 2 * H);
  h.clock.advance(2 * H);
  assert.equal(watcher.ring(), 1, '"Later" rings again at its new time');
  assert.equal(rings(h, todo.id), 2);
});

test('a time set more than a minute in the past has passed: no ring; a time set for now rings; a paused one rings once it is resumed', () => {
  const h = harness();
  const watcher = watcherOf(h);
  const now = h.clock.now();
  const yesterday = h.tasks.create({ title: 'Old errand', assigneeKind: 'human', createdBy: HUMAN_ID, at: now - 26 * H });
  const lately = h.tasks.create({ title: 'Call Paul', assigneeKind: 'human', createdBy: HUMAN_ID, at: now + H });
  h.tasks.update(lately.id, { at: now - 30 * M }, HUMAN_ID); // moved to half an hour ago
  const nowish = h.tasks.create({ title: 'Take the tea out', assigneeKind: 'human', createdBy: HUMAN_ID, at: now - 10_000 });
  assert.equal(watcher.ring(), 1, 'only the time set for now rings');
  assert.deepEqual([rings(h, yesterday.id), rings(h, lately.id), rings(h, nowish.id)], [0, 0, 1]);
  const held = h.tasks.create({ title: 'Water the plants', assigneeKind: 'human', createdBy: 'ag_ida', at: now + H });
  h.tasks.pause(held.id, HUMAN_ID);
  h.clock.advance(H + M);
  assert.equal(watcher.ring(), 0, 'paused: it does not ring');
  h.tasks.resume(held.id, HUMAN_ID);
  assert.equal(watcher.ring(), 1, 'resumed: its ring comes now – not lost');
  assert.equal(watcher.ring(), 0);
});

test('the stamp goes first: a ring whose stamp fails pushes nothing and comes at the next pass – never twice, never lost', () => {
  const h = harness();
  const watcher = watcherOf(h);
  const todo = h.tasks.create({ title: 'Pay the rent', assigneeKind: 'human', createdBy: HUMAN_ID, at: h.clock.now() + H });
  h.clock.advance(H);
  const tasks = h.tasks as unknown as { mutate: (...args: unknown[]) => unknown };
  const real = tasks.mutate.bind(h.tasks);
  tasks.mutate = () => { throw new Error('disk full'); };
  assert.equal(watcher.ring(), 0, 'not stamped: not pushed');
  assert.equal(rings(h, todo.id), 0);
  tasks.mutate = real;
  assert.equal(watcher.ring(), 1, 'the next pass rings it');
  assert.equal(watcher.ring(), 0);
});

test('a PC that starts after a ring came due waits for the sync, then rings what nobody rang – once', () => {
  const h = harness();
  const watcher = watcherOf(h);
  const todo = h.tasks.create({ title: 'Call the bank', assigneeKind: 'human', createdBy: HUMAN_ID, at: h.clock.now() + H });
  h.clock.advance(3 * H); // the PC was off when its time came
  const stop = watcher.start();
  try {
    assert.equal(watcher.ring(), 0, 'right after its start it waits for the sync');
    h.clock.advance(SETTLE_MS);
    assert.equal(watcher.ring(), 1, 'nobody rang it meanwhile: it rings now');
    assert.equal(watcher.ring(), 0, 'once');
    assert.equal(rings(h, todo.id), 1);
    const fresh = h.tasks.create({ title: 'Feed the cat', assigneeKind: 'human', createdBy: HUMAN_ID, at: h.clock.now() + H });
    h.clock.advance(H);
    assert.equal(watcher.ring(), 1, 'a time that comes after the start rings at once');
    assert.equal(rings(h, fresh.id), 1);
  } finally { stop(); }
});

/** dev_a (the smaller id) and dev_b, linked; `leave` takes dev_a out of reach, `back` brings it again. */
function twoPcs() {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  link(a, b);
  for (const pc of [a, b]) watchAwayFrom(pc.h.db, pc.h.clock.now());
  const leave = () => { net.pcs.delete('dev_a'); b.repo.patch('dev_a', { status: 'offline', lastSeenAt: b.h.clock.now() }); };
  const back = () => { net.pcs.set('dev_a', a); b.repo.patch('dev_a', { status: 'online', lastSeenAt: b.h.clock.now() }); };
  const both = (ms: number) => { for (const pc of [a, b]) pc.h.clock.advance(ms); };
  return { a, b, leave, back, both };
}
const ringOf = (pc: Pc) => watcherOf(pc.h).ring();
const total = (pcs: Pc[], taskId: string) => pcs.reduce((sum, pc) => sum + rings(pc.h, taskId), 0);

test('two devices of one company: every to-do rings once in all, whichever PC rings it – across a takeover and a return', async () => {
  const { a, b, leave, back, both } = twoPcs();
  const t0 = a.h.clock.now();
  const todos = [1, 2, 3, 4].map((hour) => a.h.tasks.create({ title: `Errand ${hour}`, assigneeKind: 'human', createdBy: HUMAN_ID, at: t0 + hour * H }));
  await settle();
  both(H + 1000);
  assert.deepEqual([ringOf(a), ringOf(b)], [1, 0], 'dev_a is there: only it rings');
  await settle(); // its stamp reaches dev_b
  leave();
  both(H);
  assert.deepEqual([ringOf(b)], [1], 'dev_a is gone: dev_b rings the next one');
  both(H);
  assert.deepEqual([ringOf(b)], [1]);
  assert.equal(ringOf(b), 0, 'and each once');
  back();
  assert.ok(await a.sync.catchUp('dev_b', undefined), 'dev_b\'s stamps reach dev_a');
  await settle();
  assert.equal(ringOf(a), 0, 'dev_a, back, rings nothing dev_b rang');
  both(H);
  assert.deepEqual([ringOf(a), ringOf(b)], [1, 0], 'the last one: dev_a again');
  await settle();
  for (const todo of todos) assert.equal(total([a, b], todo.id), 1, `${todo.title} rang once in all`);
  for (const pc of [a, b]) assert.equal(ringOf(pc), 0, 'nothing is left to ring');
});

test('two devices: the smaller PC starting again after the other rang waits for the sync – the stamp arrives first, no second ring', async () => {
  const { a, b, leave, back, both } = twoPcs();
  const todo = a.h.tasks.create({ title: 'Zahnarzt', assigneeKind: 'human', createdBy: HUMAN_ID, at: a.h.clock.now() + H });
  await settle();
  leave(); // dev_a goes off
  both(2 * H);
  assert.equal(ringOf(b), 1, 'dev_b rings while dev_a is gone');
  const stop = watcherOf(a.h).start(); // dev_a starts again, its row still unstamped
  try {
    assert.equal(ringOf(a), 0, 'right after its start dev_a waits for the sync');
    back();
    assert.ok(await a.sync.catchUp('dev_b', undefined));
    await settle();
    a.h.clock.advance(SETTLE_MS);
    assert.equal(ringOf(a), 0, 'the stamp came: dev_a does not ring it again');
    assert.equal(total([a, b], todo.id), 1);
  } finally { stop(); }
});
