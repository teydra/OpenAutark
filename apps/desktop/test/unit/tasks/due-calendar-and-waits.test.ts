// Round 84 A+B (runtime/tasks/due.ts): a calendar repeat keeps its clock time across a clock change (the anchor repeatFrom is
// saved for daily, weekdays, weekly, monthly and day/week intervals; elapsed-minute and hourly intervals have none), and a task
// that waits on other tasks is not woken by its time until the wait is released; a timed outside wait still is.
// Owns: these assertions only. Never: the repeat arithmetic itself (shared/model/repeat.ts) or the wait release (depends.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TaskTimes } from '../../../src/runtime/tasks/due.ts';
import { wallOf } from '../../../src/shared/text/when.ts';
import type { Task } from '../../../src/shared/model/tasks.ts';

const ZONE = 'Europe/Vienna';
const BASE = Date.parse('2026-03-28T01:30Z'); // 02:30 in Vienna, the day before the clocks skip it

function todo(id: string, extra: Partial<Task> = {}): Task {
  return { id, title: id, notes: '', kind: 'todo', createdBy: 'Lead', assigneeKind: 'agent', assigneeId: 'Kim', status: 'open', priority: 0, rev: 1, ledger: {}, ...extra } as Task;
}

function fixture(...rows: Task[]) {
  const map = new Map(rows.map((row) => [row.id, row]));
  const wakes: unknown[] = [];
  const s: any = { now: BASE, clock: { now: () => s.now }, settings: { get: () => ({ profile: { timezone: ZONE } }) }, org: { get: (id: string) => ({ id, name: id }) },
    db: { tx: (fn: () => unknown) => fn(), get: () => undefined, all: () => [] }, wakes: { wake: (w: unknown) => wakes.push(w), cancel: () => {} } };
  const repo = { get: (id: string) => map.get(id), save: (t: Task) => { map.set(t.id, t); return true; }, children: () => [],
    dueTimes: (now: number) => [...map.values()].filter((t) => t.at !== undefined && t.at <= now), nextTimeAfter: () => undefined };
  s.tasks = { repo, emit: (t: Task) => t, mutate: (id: string, fn: (draft: Task) => void) => { const draft = structuredClone(map.get(id)!); fn(draft); map.set(id, draft); return draft; },
    life: { changed: () => {}, finished: () => {} } };
  return { s, wakes, get: (id: string) => map.get(id)! };
}

/** Runs a repeating task twice, each time at its own time: the first round crosses the 29 March gap. */
function series(repeat: string, at = BASE) {
  const { s, get } = fixture(todo('run', { at, ledger: { repeat } }));
  const times = new TaskTimes(s);
  const advance = () => { s.now = get('run').at!; times.run(s.now); return wallOf(get('run').at!, ZONE); };
  return [advance(), advance()];
}

test('a daily 02:30 run is back at 02:30 on Monday after the gap moved it to 03:30', () => {
  const [gap, monday] = series('daily');
  assert.equal(gap.minutes, 210); // 29 March 02:30 does not exist: 03:30
  assert.deepEqual([monday.date, monday.minutes], ['2026-03-30', 150]);
});

test('weekdays and weekly runs keep their clock time too; a monthly one keeps its day', () => {
  assert.equal(series('weekdays')[1].minutes, 150);
  assert.equal(series('weekly', Date.parse('2026-03-22T01:30Z'))[1].minutes, 150); // Sunday 22 March 02:30, then the gap on the 29th
  const [feb, mar] = series('monthly', Date.parse('2026-01-31T08:00Z'));
  assert.deepEqual([feb.date, mar.date], ['2026-02-28', '2026-03-31']);
});

test('an elapsed-minute or hourly interval keeps no anchor and still counts elapsed time', () => {
  for (const repeat of ['30m', '2h']) {
    const { s, get } = fixture(todo('run', { at: BASE, ledger: { repeat } }));
    s.now = BASE;
    new TaskTimes(s).run(s.now);
    assert.equal(get('run').ledger.repeatFrom, undefined, repeat);
  }
  const { s, get } = fixture(todo('run', { at: BASE, ledger: { repeat: '2h' } }));
  new TaskTimes(s).run(BASE);
  assert.equal(get('run').at, BASE + 2 * 3_600_000);
});

test('a review that waits on its draft is not woken or stamped by its time', () => {
  const waitingOn = { on: 'task' as const, ids: ['draft'], since: BASE - 1000, why: 'After: draft' };
  const { s, wakes, get } = fixture(todo('draft'), todo('review', { at: BASE, status: 'waiting', dependsOn: ['draft'], waitingOn }));
  const times = new TaskTimes(s);
  times.run(BASE);
  assert.equal(wakes.length, 0);
  assert.equal(get('review').ledger.ringedAt, undefined);
  assert.equal(times.next(BASE), undefined);
  // released: the same time is handled once
  const released = structuredClone(get('review'));
  released.status = 'open';
  delete released.waitingOn;
  s.tasks.repo.save(released);
  times.run(BASE);
  assert.equal(wakes.length, 1);
  assert.equal(get('review').ledger.ringedAt, BASE);
});

test('a timed outside wait is still woken and opens', () => {
  const waitingOn = { on: 'outside' as const, since: BASE - 1000, why: 'Waiting for the date' };
  const { s, wakes, get } = fixture(todo('call', { at: BASE, status: 'waiting', waitingOn }));
  new TaskTimes(s).run(BASE);
  assert.equal(wakes.length, 1);
  assert.equal(get('call').status, 'open');
});
