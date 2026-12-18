// A task's time (src/runtime/tasks/due.ts, tasks/timers.ts settleRing). The person's ring is stored once:
// a ring is due when a to-do's time is reached and the row says it has not rung (ledger.ringedAt – no mark of a PC's own);
// the stamp goes on the row before the push, so a ring never fires twice and one that could not be stamped comes at the
// next pass – never lost; a time set more than a minute in the past has passed already and does not ring; a PC that comes
// back waits for the sync before it rings what came due while it was away; two PCs of one company ring each to-do once,
// whichever of them rings it.
// Owns: these assertions only. Never: real timers, network or engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { SETTLE_MS, SOON_MS, TaskTimes } from '../../../src/runtime/tasks/due.ts';
import { CalendarRepo } from '../../../src/runtime/calendar/repo.ts';
import { nextRepeat, repeatWord } from '../../../src/shared/model/repeat.ts';
import { agent, harness } from '../chat/harness.ts';
import type { Task } from '../../../src/shared/model/tasks.ts';
import { link, makePc, Net, settle, type Pc } from '../devices/sync-net.ts';

const M = 60_000;
const H = 60 * M;

type World = { services: unknown; clock: { now(): number }; notified: unknown[] };
const timesByWorld = new WeakMap<object, TaskTimes>();
/** The task times of one world; `ring` handles what is due and says how many notices went out; `start` is the app's start. */
function watcherOf(h: World) {
  let times = timesByWorld.get(h);
  if (!times) timesByWorld.set(h, times = new TaskTimes(h.services as ConstructorParameters<typeof TaskTimes>[0]));
  return {
    ring(): number { const before = h.notified.length; times.run(h.clock.now()); return h.notified.length - before; },
    start(): () => void { times.resumed(h.clock.now()); return () => {}; },
  };
}const rings = (h: { notified: Array<{ kind: string; title: string; taskId?: string }> }, taskId?: string) => h.notified.filter((note) => note.kind === 'todo' && note.title.startsWith('Due: ') && (taskId === undefined || note.taskId === taskId)).length;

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

/** dev_a (the smaller id) and dev_b, linked; `leave` takes dev_a out of reach, `back` brings it again; `apart` cuts the link both ways, `joined` brings it up and syncs. */
function twoPcs() {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  link(a, b);
  for (const pc of [a, b]) { // the shared numbers (runtime/numbers lists.ts) – the rig numbers each PC's rows by itself
    pc.h.db.run('UPDATE devices SET n = NULL');
    pc.h.db.run("UPDATE devices SET n = CASE id WHEN 'dev_a' THEN 1 ELSE 2 END");
  }
  const leave = () => { net.pcs.delete('dev_a'); b.repo.patch('dev_a', { status: 'offline', lastSeenAt: b.h.clock.now() }); };
  const back = () => { net.pcs.set('dev_a', a); b.repo.patch('dev_a', { status: 'online', lastSeenAt: b.h.clock.now() }); };
  const both = (ms: number) => { for (const pc of [a, b]) pc.h.clock.advance(ms); };
  const apart = () => net.part(a, b);
  const joined = async () => { net.together(a, b); a.sync.core.online('dev_b'); b.sync.core.online('dev_a'); await settle(); await settle(); };
  return { a, b, leave, back, both, apart, joined };
}
const ringOf = (pc: Pc) => watcherOf(pc.h).ring();
const total = (pcs: Pc[], taskId: string) => pcs.reduce((sum, pc) => sum + rings(pc.h, taskId), 0);

test('two devices of one company (18.12.2026): only the company PC rings – the other never takes over while it is out of reach', async () => {
  const { a, b, leave, back, both } = twoPcs();
  const t0 = a.h.clock.now();
  const todos = [1, 2, 3].map((hour) => a.h.tasks.create({ title: `Errand ${hour}`, assigneeKind: 'human', createdBy: HUMAN_ID, at: t0 + hour * H }));
  await settle();
  both(H + 1000);
  assert.deepEqual([ringOf(a), ringOf(b)], [1, 0], 'dev_a is the company PC: only it rings');
  await settle(); // its stamp reaches dev_b
  leave();
  both(2 * H);
  assert.equal(ringOf(b), 0, 'dev_a out of reach for hours: dev_b does not take over');
  back();
  assert.equal(ringOf(a), 1, 'dev_a, back, rings what came due meanwhile – in one notice');
  await settle();
  for (const todo of todos) assert.ok(a.h.tasks.get(todo.id)!.ledger.ringedAt, `${todo.title} rang`);
  assert.equal(b.h.notified.length, 0, 'dev_b rang nothing at all');
  for (const pc of [a, b]) assert.equal(ringOf(pc), 0, 'nothing is left to ring');
});

/** dev_b's next change wins over what dev_a changes meanwhile: its list is further on. */
const getAhead = (pc: Pc) => { for (let i = 0; i < 6; i++) pc.h.tasks.create({ title: `Filler ${i}`, assigneeKind: 'human', createdBy: HUMAN_ID }); };

test('a to-do edited on the other PC while the link was down does not ring again: what rang stays rung, the edit wins', async () => {
  const { a, b, both, apart, joined } = twoPcs();
  const todo = a.h.tasks.create({ title: 'Zahnarzt', assigneeKind: 'human', createdBy: HUMAN_ID, at: a.h.clock.now() + H });
  await settle();
  apart();
  both(H + 1000);
  assert.equal(ringOf(a), 1, 'dev_a rings it');
  getAhead(b);
  both(M);
  b.h.tasks.update(todo.id, { title: 'Zahnarzt, Karte mitnehmen' }, HUMAN_ID);
  await joined();
  assert.equal(a.h.tasks.get(todo.id)!.title, 'Zahnarzt, Karte mitnehmen', 'the later edit wins');
  assert.deepEqual([ringOf(a), ringOf(b)], [0, 0], 'it rang already');
  assert.ok(b.h.tasks.get(todo.id)!.ledger.ringedAt, 'dev_b knows it rang');
  b.h.tasks.snooze(todo.id, b.h.clock.now() + H);
  await settle();
  both(H + 1000);
  assert.deepEqual([ringOf(a), ringOf(b)], [1, 0], 'a new time rings again');
});

test('a repeating task edited on the other PC while the link was down: its round runs once and its next time stays; a new time set there wins', async () => {
  const { a, b, both, apart, joined } = twoPcs();
  for (const pc of [a, b]) pc.h.org.add(agent('ag_ida', 'Ida', pc === a ? {} : { deviceId: 'dev_a' }));
  const t0 = a.h.clock.now();
  const make = (title: string) => a.h.tasks.create({ title, assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy: 'ag_ida', at: t0 + H, repeat: '2h' });
  const [task, moved] = [make('Check the reply'), make('Check the shop')];
  const wakes = (id: string) => a.h.wakeRows().filter((row) => row.task_id === id && row.reason === 'schedule').length;
  await settle();
  apart();
  both(H + 1000);
  ringOf(a);
  const next = a.h.tasks.get(task.id)!.at!;
  assert.ok(next > a.h.clock.now(), 'the round ran, the next time is ahead');
  const ran = wakes(task.id);
  a.h.db.run("DELETE FROM wakes"); // the round was taken and done
  getAhead(b);
  both(M);
  b.h.tasks.update(task.id, { title: 'Check the reply from Paul' }, HUMAN_ID);
  const chosen = b.h.clock.now() + 5 * H;
  b.h.tasks.update(moved.id, { at: chosen }, HUMAN_ID);
  await joined();
  ringOf(a);
  assert.equal(ran, 1);
  assert.equal(wakes(task.id), 0, 'the round does not run a second time');
  for (const pc of [a, b]) {
    assert.deepEqual([pc.h.tasks.get(task.id)!.title, pc.h.tasks.get(task.id)!.at], ['Check the reply from Paul', next], `${pc.id}: the edit and the next time`);
    assert.equal(pc.h.tasks.get(moved.id)!.at, chosen, `${pc.id}: the new time set there`);
  }
});

test('a task the sync replaced has a higher rev than the copy it replaced, so an open window takes it', async () => {
  const { a, b, both, apart, joined } = twoPcs();
  const task = a.h.tasks.create({ title: 'Invoice', assigneeKind: 'human', createdBy: HUMAN_ID });
  await settle();
  apart();
  for (const title of ['Invoice 1', 'Invoice 2', 'Invoice 3']) a.h.tasks.update(task.id, { title }, HUMAN_ID);
  const before = a.h.tasks.get(task.id)!.rev;
  getAhead(b);
  both(M);
  b.h.tasks.update(task.id, { title: 'Invoice, paid' }, HUMAN_ID);
  await joined();
  const after = a.h.tasks.get(task.id)!;
  assert.equal(after.title, 'Invoice, paid');
  assert.ok(after.rev > before, `rev ${after.rev} is newer than ${before}`);
});

test('preferences.companyPc names the company PC by its number on every PC; a number no own PC carries: nobody takes over, the work waits until it is cleared', async () => {
  const { a, b, both } = twoPcs();
  let pin: number | null = 2;
  for (const pc of [a, b]) {
    (pc.h.services as unknown as Record<string, unknown>).settings = { get: () => ({ preferences: { companyPc: pin } }) };
  }
  const first = a.h.tasks.create({ title: 'Zahnarzt', assigneeKind: 'human', createdBy: HUMAN_ID, at: a.h.clock.now() + H });
  await settle();
  both(H + 1000);
  assert.deepEqual([ringOf(a), ringOf(b)], [0, 1], 'pinned to number 2: dev_b rings');
  await settle();
  assert.equal(total([a, b], first.id), 1);
  pin = 9;
  const next = a.h.tasks.create({ title: 'Steuer', assigneeKind: 'human', createdBy: HUMAN_ID, at: a.h.clock.now() + H });
  await settle();
  both(H + 1000);
  assert.deepEqual([ringOf(a), ringOf(b)], [0, 0], 'no PC 9 (a removed one): no PC takes over, the ring waits');
  pin = null; // the handoff clears it (settings.update preferences.companyPc null)
  assert.deepEqual([ringOf(a), ringOf(b)], [1, 0], 'cleared: the smallest number, dev_a, rings it');
  await settle();
  assert.equal(total([a, b], next.id), 1);
});

test('without a pin, a PC agents may not work on is passed over for the company PC', async () => {
  const { a, b, both } = twoPcs();
  for (const pc of [a, b]) pc.h.db.run("UPDATE devices SET comm_only = 1 WHERE id = 'dev_a'");
  const todo = a.h.tasks.create({ title: 'Zahnarzt', assigneeKind: 'human', createdBy: HUMAN_ID, at: a.h.clock.now() + H });
  await settle();
  both(H + 1000);
  assert.deepEqual([ringOf(a), ringOf(b)], [0, 1], 'dev_a (number 1) is comm-only: dev_b rings');
  await settle();
  assert.equal(total([a, b], todo.id), 1);
});

test('an agent\'s task wakes its owner when its time comes: once, and a wait on the world opens', () => {
  const h = harness();
  h.org.add(agent('ag_ida', 'Ida'));
  const times = watcherOf(h);
  const task = h.tasks.create({ title: 'Check the reply', assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy: 'ag_ida', at: h.clock.now() + H, waitingOn: { on: 'outside', why: 'Paul answers' } });
  const due = () => h.wakeRows().filter((row) => row.task_id === task.id && row.reason === 'schedule');
  times.ring();
  assert.equal(due().length, 0, 'its time is ahead');
  h.clock.advance(H);
  times.ring();
  times.ring();
  assert.equal(due().length, 1);
  assert.match(due()[0].note!, /^It is time for "Check the reply"/);
  assert.equal(h.tasks.get(task.id)!.status, 'open');
});

test('work that runs late because the PC slept says so on the task and in the wake; on time it says nothing', () => {
  const h = harness();
  h.org.add(agent('ag_ida', 'Ida'));
  const times = watcherOf(h);
  const onTime = h.tasks.create({ title: 'On time', assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy: 'ag_ida', at: h.clock.now() + H });
  h.clock.advance(H);
  times.ring();
  assert.equal(h.tasks.get(onTime.id)!.ledger.facts, undefined, 'on time: no note');
  const task = h.tasks.create({ title: 'Send the report', assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy: 'ag_ida', at: h.clock.now() + H });
  h.clock.advance(3 * H); // asleep through its time
  times.start(); // the power resume
  times.ring();
  assert.deepEqual(h.tasks.get(task.id)!.ledger.facts, ['Ran 2 h late: the PC was asleep.']);
  const wake = h.wakeRows().find((row) => row.task_id === task.id && row.reason === 'schedule')!;
  assert.match(wake.note!, /Ran 2 h late: the PC was asleep\./);
  const todo = h.tasks.create({ title: 'Call Paul', assigneeKind: 'human', createdBy: HUMAN_ID, at: h.clock.now() + H });
  h.clock.advance(H + 20 * M);
  times.start();
  h.clock.advance(SETTLE_MS);
  assert.equal(times.ring(), 1);
  assert.deepEqual(h.tasks.get(todo.id)!.ledger.facts, [`Ran ${20 + SETTLE_MS / M} min late: the PC was asleep.`]);
});

test('a repeating task: an agent\'s moves on as it wakes; "done" ends a round, not the task', () => {
  const h = harness();
  h.org.add(agent('ag_ida', 'Ida'));
  const times = watcherOf(h);
  const at = h.clock.now() + H;
  const agents = h.tasks.create({ title: 'Daily report', assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy: 'ag_ida', at, repeat: 'daily' });
  const persons = h.tasks.create({ title: 'Stretch', assigneeKind: 'human', createdBy: HUMAN_ID, at, repeat: '2h' });
  h.clock.advance(H);
  times.ring();
  assert.equal(h.tasks.get(agents.id)!.at, nextRepeat('daily', at, at), 'moved at the wake');
  h.tasks.finish(agents.id, { status: 'done', summary: 'sent' }, 'ag_ida');
  assert.deepEqual([h.tasks.get(agents.id)!.status, h.tasks.get(agents.id)!.at], ['open', nextRepeat('daily', at, at)]);
  h.tasks.finish(persons.id, { status: 'done', summary: 'Done' }, HUMAN_ID);
  assert.deepEqual([h.tasks.get(persons.id)!.status, h.tasks.get(persons.id)!.at], ['open', at + 2 * H]);
  h.tasks.finish(agents.id, { status: 'dropped', summary: 'no longer needed' }, 'ag_ida');
  assert.equal(h.tasks.get(agents.id)!.status, 'dropped', 'dropping ends it');
});

test('repeat words and the next time', () => {
  const monday = Date.parse('2026-12-14T09:00:00Z');
  const day = 24 * H;
  assert.equal(nextRepeat('daily', monday, monday, 'UTC'), monday + day);
  assert.equal(nextRepeat('weekdays', monday + 4 * day, monday + 4 * day, 'UTC'), monday + 7 * day, 'Friday to Monday');
  assert.equal(nextRepeat('weekly', monday, monday + 20 * day, 'UTC'), monday + 21 * day, 'missed rounds are one');
  assert.equal(nextRepeat('monthly', Date.parse('2027-01-31T09:00:00Z'), 0, 'UTC'), Date.parse('2027-02-28T09:00:00Z'));
  assert.equal(nextRepeat('30m', monday, monday + 45 * M, 'UTC'), monday + 60 * M);
  assert.deepEqual([repeatWord('Daily'), repeatWord('3d'), repeatWord('sometimes'), repeatWord({ times: ['09:00'], days: [1, 2, 3, 4, 5] })], ['daily', '3d', undefined, 'weekdays']);
});

test('an appointment of the person starting soon is noticed once; a moved one again; not the company\'s, an all-day or a declined one', () => {
  const h = harness();
  const watcher = watcherOf(h);
  const calendar = new CalendarRepo(h.db);
  const now = h.clock.now();
  const event = (id: string, ownerId: string, extra: object = {}) => ({
    id, ownerId, kind: 'event' as const, title: id, startAt: now + H, endAt: now + 2 * H, sourceId: 'local', setBy: 'person' as const,
    state: 'planned' as const, createdBy: HUMAN_ID, rev: 0, createdAt: now, updatedAt: now, ...extra,
  });
  calendar.insert(event('Standup', HUMAN_ID));
  calendar.insert(event('Offsite', 'company'));
  calendar.insert(event('Holiday', HUMAN_ID, { allDay: true }));
  calendar.insert(event('Sales', HUMAN_ID, { meeting: { response: 'declined' } }));
  assert.equal(watcher.ring(), 0, 'still an hour ahead');
  h.clock.advance(H - SOON_MS);
  assert.equal(watcher.ring(), 1, 'it starts soon');
  const note = h.notified.at(-1)!;
  assert.match(note.title, /^Soon: Standup at \d\d:\d\d$/);
  assert.equal(watcher.ring(), 0, 'once');
  calendar.save({ ...calendar.get('Standup')!, startAt: now + 3 * H, endAt: now + 4 * H, rev: 1 }, 0);
  h.clock.advance(2 * H);
  assert.equal(watcher.ring(), 1, 'moved: noticed for its new start');
});

test('500 to-dos that already rang do not hide an older one that has not', () => {
  const h = harness();
  const watcher = watcherOf(h);
  const now = h.clock.now();
  const old = h.tasks.create({ title: 'Send the tax form', assigneeKind: 'human', createdBy: HUMAN_ID, at: now + M });
  const repo = (h.tasks as unknown as { repo: { get(id: string): Task; insert(task: Task): void } }).repo;
  const seed = repo.get(old.id);
  for (let i = 0; i < 500; i++) repo.insert({ ...seed, id: `task_rung${i}`, at: now + 2 * M, ledger: { ...seed.ledger, ringedAt: now + 2 * M } });
  h.clock.advance(3 * M);
  watcher.ring();
  assert.equal(h.tasks.get(old.id)!.ledger.ringedAt, old.at, 'the oldest due to-do rang');
});

test('a repeat keeps the seconds of its time', () => {
  const at = Date.parse('2026-12-14T10:00:30.250Z');
  for (const [word, days] of [['daily', 1], ['weekdays', 1], ['weekly', 7], ['2d', 2]] as const) assert.equal(nextRepeat(word, at, at, 'UTC'), at + days * 24 * H, word);
  assert.equal(nextRepeat('monthly', at, at, 'UTC'), Date.parse('2027-01-14T10:00:30.250Z'));
});
