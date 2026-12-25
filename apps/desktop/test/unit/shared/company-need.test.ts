// 12.1.3 (23.12.2026): when a closed company starts by itself (shared/model/company-need.ts) – open work and the next due time,
// also after a restart of the PC; the person's quit, an update and a crash loop hold it. The C# twin (WakeHelper.cs Life.NeedOf)
// runs the same cases in test/unit/computer/wake-helper.test.ts. Owns: these assertions. Never: files, processes or a real start.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLOCK_SLIP_MS, CRASH_WINDOW_MS, PERSON_SETTLE_MS, crashHoldMs, failsOf, needOf, type NeedInput } from '../../../src/shared/model/company-need.ts';
import { UPDATE_GRACE_MS } from '../../../src/shared/model/launch.ts';

const NOW = 1_800_000_000_000;
const MIN = 60_000;
const BOOT = NOW - 2 * MIN; // the PC started two minutes ago
const work = (open: boolean, next: number | null = null) => ({ v: 1 as const, at: BOOT - 60 * MIN, open, next });
const need = (over: Partial<NeedInput>) => needOf({ work: undefined, nextDue: undefined, run: undefined, now: NOW, since: BOOT, ...over });

test('a company with nothing to do stays closed', () => {
  assert.equal(need({}), undefined);
  for (const run of [{ state: 'running', at: BOOT - 60 * MIN, pid: 7 }, { state: 'quit', by: 'system', at: BOOT - MIN }, { state: 'quit', by: 'person', at: BOOT - MIN }] as const) {
    assert.equal(need({ run, work: work(false) }), undefined);
  }
});

test('a file exchange starts only a company at rest, including a slot missed while it was closing', () => {
  const run = { state: 'quit', by: 'rest', at: NOW - MIN } as const;
  const files = { ...work(false), at: run.at, filesAt: run.at - MIN };
  assert.deepEqual(need({ run, work: files }), { at: NOW, why: 'files' });
  assert.equal(need({ run, work: { ...files, removed: true } }), undefined);
  assert.equal(need({ run, work: { ...files, filesAt: Number.NaN } }), undefined);
  assert.equal(need({ work: files }), undefined);
  assert.equal(need({ run: { ...run, state: 'running' }, work: files }), undefined);
  for (const by of ['person', 'system', 'update', 'launcher'] as const) {
    assert.equal(need({ run: { ...run, by, at: BOOT - MIN }, work: files }), undefined);
    assert.equal(need({ run: { ...run, by }, work: files }), undefined);
  }
});

test('the earlier time starts a resting company; on a tie, its own work wins', () => {
  const run = { state: 'quit', by: 'rest', at: NOW - MIN } as const;
  const filesAt = NOW + MIN;
  const first = (next: number) => need({ run, work: { ...work(false, next), filesAt } });
  assert.deepEqual(first(filesAt + 1), { at: filesAt, why: 'files' });
  assert.deepEqual(first(filesAt - 1), { at: filesAt - 1, why: 'due' });
  assert.deepEqual(first(filesAt), { at: filesAt, why: 'due' });
  assert.deepEqual(need({ run, work: { ...work(true), filesAt: NOW - MIN } }), { at: NOW, why: 'open' });
});

test('open work starts it at once after a restart, a power cut, a kill – and after a quit from before the restart', () => {
  for (const run of [{ state: 'quit', by: 'system', at: BOOT - MIN }, { state: 'running', at: BOOT - 600 * MIN, pid: 7 }, { state: 'quit', by: 'person', at: BOOT - 60 * MIN }, { state: 'running', at: NOW - MIN, pid: 7 }] as const) {
    assert.deepEqual(need({ run, work: work(true) }), { at: NOW, why: 'open' });
  }
});

test('closing has to close: after the person’s quit open work waits, a due time comes after the settle time', () => {
  const run = { state: 'quit', by: 'person', at: NOW - MIN } as const;
  assert.equal(need({ run, work: work(true) }), undefined);
  assert.deepEqual(need({ run, work: work(true, NOW + MIN) }), { at: run.at + PERSON_SETTLE_MS, why: 'due' });
  assert.deepEqual(need({ run, work: work(false, NOW + 60 * MIN) }), { at: NOW + 60 * MIN, why: 'due' });
});

test('a time that passed while the PC was off starts it now; one the running app already had does not', () => {
  const off = { state: 'quit', by: 'system', at: BOOT - 600 * MIN } as const;
  assert.deepEqual(need({ run: off, work: work(false, NOW - 300 * MIN) }), { at: NOW, why: 'due' });
  assert.equal(need({ run: off, work: work(false, off.at - MIN) }), undefined);
  assert.equal(need({ work: work(false, NOW - MIN) }), undefined, 'no run state: nothing is known to have been missed');
});

test('a time the app never got to, because it ended while it was starting for it, is still to come – until its runtime wrote a later word', () => {
  const due = NOW - 10_000, start = { state: 'running', at: due + 2_000, pid: 7 } as const, missed = work(false, due);
  assert.deepEqual(need({ run: start, work: missed }), { at: NOW, why: 'due' }, 'killed before its runtime was up');
  assert.deepEqual(need({ run: { ...start, fails: 2 }, work: missed }), { at: start.at + CRASH_WINDOW_MS, why: 'due' }, 'the third end in a row: held, not lost');
  assert.deepEqual(need({ run: { ...start, fails: 2 }, work: missed, since: start.at + 1 }), { at: NOW, why: 'due' }, 'the PC restarted meanwhile');
  assert.deepEqual(need({ run: { state: 'quit', by: 'system', at: start.at }, work: missed }), { at: NOW, why: 'due' });
  assert.deepEqual(need({ run: { state: 'quit', by: 'person', at: start.at }, work: missed }), { at: start.at + PERSON_SETTLE_MS, why: 'due' });
  assert.equal(need({ run: start, work: { ...missed, at: due + 1 } }), undefined, 'its runtime was up: what is left of it is open work');
  assert.equal(need({ run: start, work: { open: false, next: due } }), undefined, 'a word without its time proves nothing');
});

test('without a work state next-due.json of an older version counts; with one it does not', () => {
  const run = { state: 'quit', by: 'system', at: BOOT - 600 * MIN } as const;
  assert.deepEqual(need({ run, nextDue: NOW + 9 * MIN }), { at: NOW + 9 * MIN, why: 'due' });
  assert.equal(need({ run, nextDue: null }), undefined);
  assert.equal(need({ run, work: work(false, null), nextDue: NOW + 9 * MIN }), undefined);
});

test('an update keeps its time, then open work goes on', () => {
  const run = { state: 'quit', by: 'update', at: NOW - MIN } as const;
  assert.deepEqual(need({ run, work: work(true) }), { at: run.at + UPDATE_GRACE_MS, why: 'open' });
});

test('a company that ended itself to rest holds nothing: open work starts it at once, its next time at that time', () => {
  const run = { state: 'quit', by: 'rest', at: NOW - MIN } as const;
  assert.deepEqual(need({ run, work: work(true) }), { at: NOW, why: 'open' });
  assert.deepEqual(need({ run, work: work(false, NOW + 90 * MIN) }), { at: NOW + 90 * MIN, why: 'due' });
  assert.equal(need({ run, work: work(false) }), undefined, 'nothing to do: it stays at rest');
  assert.equal(need({ run, work: { ...work(false, run.at - 2 * MIN), at: run.at - MIN } }), undefined, 'a time the running app already had');
});

test('from the third unexpected end in a row every start waits: 30 minutes from the last one, then twice as long each time, at most 8 hours', () => {
  const run = (fails: number) => ({ state: 'running', at: NOW - MIN, pid: 7, fails } as const); // the end just found comes on top
  assert.deepEqual(need({ run: run(1), work: work(true) }), { at: NOW, why: 'open' }, 'the second end');
  for (const [fails, minutes] of [[2, 30], [3, 60], [4, 120], [5, 240], [6, 480], [40, 480]] as const) {
    assert.deepEqual(need({ run: run(fails), work: work(true) }), { at: NOW - MIN + minutes * MIN, why: 'open' }, `${fails + 1} ends`);
  }
  assert.deepEqual(need({ run: run(2), work: work(false, NOW + MIN) }), { at: NOW - MIN + CRASH_WINDOW_MS, why: 'due' }, 'a due time waits too');
  const capped = { state: 'quit', by: 'launcher', at: NOW - MIN, capped: NOW - MIN } as const;
  assert.deepEqual(need({ run: capped, work: work(true) }), { at: capped.at + CRASH_WINDOW_MS, why: 'open' }, 'the cap of an older version');
  assert.deepEqual(need({ run: { ...capped, fails: 4 }, work: work(true) }), { at: capped.at + crashHoldMs(4), why: 'open' });
});

test('a restart of the PC, a quit and a damaged count begin the row anew', () => {
  assert.deepEqual(need({ run: { state: 'running', at: BOOT - MIN, fails: 9 }, work: work(true) }), { at: NOW, why: 'open' });
  assert.equal(failsOf({ state: 'quit', by: 'person', at: NOW, fails: 9 }, NOW, BOOT), 0);
  assert.equal(failsOf(undefined, undefined, BOOT), 0);
  for (const fails of ['x', -3, Number.NaN, undefined, null]) assert.equal(failsOf({ state: 'running', at: NOW, fails: fails as number }, NOW, BOOT), 1);
  assert.equal(failsOf({ state: 'running', at: NOW, fails: 2.5 }, NOW, BOOT), 3);
});

test('damaged values start nothing by mistake', () => {
  assert.equal(need({ work: { open: 'yes' as unknown as boolean, next: Number.NaN } }), undefined);
});

test('a clock set back: the person’s quit still holds open work, a due time comes when it is due; a mark more than a day ahead holds nothing', () => {
  const quit = (ahead: number) => ({ state: 'quit', by: 'person', at: NOW + ahead } as const);
  assert.equal(need({ run: quit(60 * MIN), work: work(true) }), undefined);
  assert.deepEqual(need({ run: quit(60 * MIN), work: work(true, NOW + 9 * MIN) }), { at: NOW + 9 * MIN, why: 'due' });
  assert.deepEqual(need({ run: quit(CLOCK_SLIP_MS), work: work(true) }), { at: NOW, why: 'open' });
  assert.deepEqual(need({ run: { state: 'running', at: NOW + 60 * MIN, fails: 9 }, work: work(true) }), { at: NOW, why: 'open' }, 'a crash: a new chance');
});
