// A task's time (src/runtime/tasks/due.ts, tasks/timers.ts settleRing). The person's ring is stored once:
// a ring is due when a to-do's time is reached and the row says it has not rung (ledger.ringedAt – no mark of a PC's own);
// the stamp goes on the row before the push, so a ring never fires twice and one that could not be stamped comes at the
// next pass – never lost; a time set more than a minute in the past has passed already and does not ring; a PC that comes
// back waits for the sync before it rings what came due while it was away. Two PCs: whose turn it is is in
// devices/own-pcs-turn.test.ts; a time edited while they were apart is here. An agent's wake reads as its own note when it
// set the time itself (ledger.timeSet), else "It is time for …".
// Owns: these assertions only. Never: real timers, network or engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { SETTLE_MS, SOON_MS, TaskTimes, wakeNote } from '../../../src/runtime/tasks/due.ts';
import { dayZone } from '../../../src/runtime/day/clock.ts';
import { clockText, dayName, dueText } from '../../../src/runtime/context/time.ts';
import { CalendarRepo } from '../../../src/runtime/calendar/repo.ts';
import { nextRepeat, repeatWord } from '../../../src/shared/model/repeat.ts';
import { agent, harness } from '../chat/harness.ts';
import type { Task } from '../../../src/shared/model/tasks.ts';
import { link, makePc, Net, settle, type Pc } from '../devices/sync-net.ts';
import { RuntimeClock } from '../../../src/runtime/wakes/clock.ts';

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
}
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

/** dev_a (the smaller id) and dev_b, linked; `apart` cuts the link both ways, `joined` brings it up and syncs. */
function twoPcs() {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  link(a, b);
  for (const pc of [a, b]) { // the shared numbers (runtime/numbers lists.ts) – the rig numbers each PC's rows by itself
    pc.h.db.run('UPDATE devices SET n = NULL');
    pc.h.db.run("UPDATE devices SET n = CASE id WHEN 'dev_a' THEN 1 ELSE 2 END");
  }
  const both = (ms: number) => { for (const pc of [a, b]) pc.h.clock.advance(ms); };
  const apart = () => net.part(a, b);
  const joined = async () => { net.together(a, b); a.sync.core.online('dev_b'); b.sync.core.online('dev_a'); await settle(); await settle(); };
  return { a, b, both, apart, joined };
}
const ringOf = (pc: Pc) => watcherOf(pc.h).ring();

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
  const [onA, onB] = [ringOf(a), ringOf(b)];
  assert.equal(onA + onB, 1, 'a new time rings again, on one of the two');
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

test('the next time is one of this PC\'s own work: an agent\'s task counts where the agent runs, and moves along with the agent', async () => {
  const { a, b } = twoPcs();
  for (const pc of [a, b]) pc.h.org.add(agent('ag_ida', 'Ida', pc === a ? {} : { deviceId: 'dev_a' }));
  const told = new Map<string, number | undefined>();
  const clocks = [a, b].map((pc) => {
    const clock = new RuntimeClock(pc.h.services as unknown as ConstructorParameters<typeof RuntimeClock>[0], {
      timers: { set: () => 0, clear: () => {} }, nextDue: { report: (at) => { told.set(pc.id, at); } } });
    new TaskTimes(pc.h.services as unknown as ConstructorParameters<typeof TaskTimes>[0]).join(clock);
    clock.start();
    return clock;
  });
  try {
    const t0 = a.h.clock.now();
    a.h.tasks.create({ title: 'Check the shop', assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy: 'ag_ida', at: t0 + H });
    await settle();
    assert.equal(b.h.tasks.list({}).length, 1, 'dev_b has the task too');
    assert.deepEqual([told.get('dev_a'), told.get('dev_b')], [t0 + H, undefined], 'only the PC she runs on waits for it');
    a.h.tasks.create({ title: 'Call Paul', assigneeKind: 'human', createdBy: HUMAN_ID, at: t0 + 2 * H });
    await settle();
    assert.deepEqual([told.get('dev_a'), told.get('dev_b')], [t0 + H, t0 + 2 * H], 'a person\'s to-do counts on both');
    const here = agent('ag_ida', 'Ida', {});
    b.h.org.add(here); // she moved to dev_b
    b.h.bus.emit('agent.upserted', here);
    assert.equal(told.get('dev_b'), t0 + H, 'with her come her times');
    const there = agent('ag_ida', 'Ida', { deviceId: 'dev_a' });
    b.h.org.add(there);
    b.h.bus.emit('agent.upserted', there);
    assert.equal(told.get('dev_b'), t0 + 2 * H, 'back on dev_a she takes them with her');
    // dev_a goes to another person through the lists: its row changes in a listener of the same event, here one that comes last
    b.h.bus.on('numbers.changed', () => b.h.db.run("UPDATE devices SET allow = json_set(allow, '$.joinedAs', 'colleague') WHERE id = 'dev_a'"));
    b.h.bus.emit('numbers.changed', { list: 'devices', n: 1 });
    await settle();
    assert.equal(told.get('dev_b'), t0 + H, 'no PC of this person any more: her home is here');
  } finally { for (const clock of clocks) await clock.stop(); }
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
  assert.match(due()[0].note!, /^Today at \d\d:\d\d I noted for myself: "Check the reply"\. Now it is /);
  assert.equal(h.tasks.get(task.id)!.status, 'open');
});

test('the words of a wake: a time I set on my own task is my note to myself – when I wrote it, the note, the time now; one set by someone else is "It is time for"', () => {
  const zone = 'Europe/Vienna';
  const set = Date.parse('2026-12-20T17:00:00Z'); // Sun 20 Dec 18:00 in Vienna
  const now = Date.parse('2026-12-21T08:00:00Z'); // Mon 21 Dec 09:00
  const task = (extra: Partial<Task> = {}, ledger: Task['ledger'] = { timeSet: { by: 'ag_ida', at: set } }): Task => ({
    id: 'task_apple', kind: 'todo', title: 'Check the Apple review', notes: 'Look at App Store Connect and answer the reviewer.', status: 'open',
    assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy: 'ag_ida', priority: 0, at: now, ledger, sort: 0, rev: 0, createdAt: set, updatedAt: set, ...extra,
  });
  assert.equal(wakeNote(task(), now, zone),
    'Yesterday (Sun 20 Dec) at 18:00 I noted for myself: "Check the Apple review" – Look at App Store Connect and answer the reviewer. Now it is Mon 21 Dec 09:00.');
  assert.equal(wakeNote(task({ notes: '' }, { timeSet: { by: 'ag_ida', at: now - 90 * M } }), now, zone),
    'Today at 07:30 I noted for myself: "Check the Apple review". Now it is Mon 21 Dec 09:00.', 'set this morning, no notes');
  assert.equal(wakeNote(task({}, { timeSet: { by: 'ag_ida', at: set - 7 * 24 * H } }), now, zone, ['Ran 2 h late: the PC was asleep.']),
    'On Sun 13 Dec at 18:00 I noted for myself: "Check the Apple review" – Look at App Store Connect and answer the reviewer. Now it is Mon 21 Dec 09:00. Ran 2 h late: the PC was asleep.', 'a week ago, ran late');
  assert.equal(wakeNote(task({}, { timeSet: { by: HUMAN_ID, at: set } }), now, zone), 'It is time for "Check the Apple review" (task_apple).', 'the person set it');
  assert.equal(wakeNote(task({ createdBy: 'ag_max' }, { timeSet: { by: 'ag_max', at: set } }), now, zone), 'It is time for "Check the Apple review" (task_apple).', 'a colleague set it');
  // a row from before the mark: its newest logged edit of the time, else its maker at its making
  assert.match(wakeNote(task({}, {}), now, zone), /^Yesterday \(Sun 20 Dec\) at 18:00 I noted for myself/);
  const edited = { changes: [{ id: 'chg_1', at: now - H, by: HUMAN_ID, kind: 'update' as const, before: { at: null }, after: { at: now } }] };
  assert.match(wakeNote(task({}, edited), now, zone), /^It is time for /, 'the person moved it');
});

test('who set a task\'s time is kept on the row: its maker, whoever changes it later; my own sets wake me with my note, another\'s with "It is time for"', () => {
  const h = harness();
  h.org.add(agent('ag_ida', 'Ida'));
  const times = watcherOf(h);
  const t0 = h.clock.now();
  const make = (title: string, createdBy: string, at?: number) => h.tasks.create({ title, notes: `${title}, notes`, assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy, ...(at !== undefined ? { at } : {}) });
  const mine = make('Mine', 'ag_ida', t0 + 24 * H);
  const given = make('Given', HUMAN_ID, t0 + 24 * H);
  const taken = make('Given, my time', HUMAN_ID);
  const moved = make('Mine, moved by the person', 'ag_ida', t0 + 23 * H);
  const cleared = make('Mine, no time', 'ag_ida', t0 + 2 * H);
  assert.deepEqual(h.tasks.get(mine.id)!.ledger.timeSet, { by: 'ag_ida', at: t0 }, 'its maker, at its making');
  assert.equal(h.tasks.get(taken.id)!.ledger.timeSet, undefined, 'no time, no mark');
  h.clock.advance(H);
  h.tasks.update(taken.id, { at: t0 + 24 * H }, 'ag_ida');
  h.tasks.update(moved.id, { at: t0 + 24 * H }, HUMAN_ID);
  h.tasks.update(cleared.id, { at: null }, 'ag_ida');
  assert.deepEqual(h.tasks.get(taken.id)!.ledger.timeSet, { by: 'ag_ida', at: t0 + H }, 'I set the time on a task I was given');
  assert.deepEqual(h.tasks.get(moved.id)!.ledger.timeSet, { by: HUMAN_ID, at: t0 + H }, 'the person moved my time');
  assert.equal(h.tasks.get(cleared.id)!.ledger.timeSet, undefined, 'a cleared time leaves no mark');
  h.tasks.update(mine.id, { notes: 'Mine, new notes' }, HUMAN_ID);
  assert.deepEqual(h.tasks.get(mine.id)!.ledger.timeSet, { by: 'ag_ida', at: t0 }, 'an edit that leaves the time keeps whose it is');
  h.clock.advance(23 * H);
  times.ring();
  const zone = dayZone(h.services as Parameters<typeof dayZone>[0]);
  const now = h.clock.now();
  const note = (id: string) => h.wakeRows().find((row) => row.task_id === id && row.reason === 'schedule')!.note!;
  const since = (at: number) => `Yesterday (${dayName(at, zone, now)}) at ${clockText(at, zone)}`;
  assert.equal(note(mine.id), `${since(t0)} I noted for myself: "Mine" – Mine, new notes. Now it is ${dueText(now, zone, now)}.`);
  assert.equal(note(taken.id), `${since(t0 + H)} I noted for myself: "Given, my time" – Given, my time, notes. Now it is ${dueText(now, zone, now)}.`);
  assert.equal(note(given.id), `It is time for "Given" (${given.id}).`);
  assert.equal(note(moved.id), `It is time for "Mine, moved by the person" (${moved.id}).`);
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
  assert.match(note.tag ?? '', /^soon:/, 'its own notice, not the to-dos\' due notice');
  assert.equal(note.closeAfterMs, SOON_MS, 'it stays on the phone until the appointment starts');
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
