// The schedule row's read model follows the timer and shows only the history kept on this PC.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from '../chat/harness.ts';
import { SchedulerImpl } from '../../../src/runtime/schedules/scheduler.ts';
import type { ScheduleSpec } from '../../../src/shared/model/tasks.ts';

const hour = 3_600_000;

function setup() {
  const h = harness();
  h.org.add(agent('ag_tom', 'Tom'));
  const reminder = (spec: ScheduleSpec) => h.scheduler.create({ ownerId: 'ag_tom', kind: 'reminder', title: 'Check in', spec, payload: {} });
  return { ...h, reminder };
}

test('schedule row previews the actual next slots, stopping at maxRuns or pause', () => {
  const h = setup();
  const now = h.clock.now();
  const item = h.reminder({ everyMs: hour, maxRuns: 4, until: now + 4 * hour });
  assert.deepEqual(item.nextRuns, [now + hour, now + 2 * hour, now + 3 * hour]);
  h.clock.advance(2 * hour);
  h.scheduler.tick();
  assert.deepEqual(h.scheduler.list()[0].nextRuns, [now + 3 * hour, now + 4 * hour], 'preview follows the armed time, not the current time');
  h.scheduler.update(item.id, { active: false }, 'human');
  assert.equal(h.scheduler.get(item.id)?.nextRuns, undefined);
  const max = h.reminder({ everyMs: hour, maxRuns: 1 });
  assert.equal(max.nextRuns?.length, 1, 'a one-run schedule has only one preview slot');
});

test('a late skipped reminder and a later wake are recorded, even after restart', () => {
  const h = setup();
  const now = h.clock.now();
  const item = h.reminder({ everyMs: hour, catchUp: 'skip' });
  h.clock.advance(2 * hour);
  h.scheduler.tick();
  assert.equal(h.wakes.dueAgents(h.clock.now()).length, 0);
  h.clock.advance(hour);
  h.scheduler.tick();
  assert.deepEqual(h.wakes.dueAgents(h.clock.now()), ['ag_tom']);
  const restarted = new SchedulerImpl(h.services, { timers: h.timers });
  const history = restarted.get(item.id)?.recentRuns;
  assert.deepEqual(history?.map(({ plannedAt, handledAt, status }) => [plannedAt, handledAt, status]), [
    [now + 3 * hour, now + 3 * hour, 'wake-queued'],
    [now + hour, now + 2 * hour, 'missed'],
  ]);
  assert.ok(history?.[1].reason);
  assert.deepEqual(h.of('schedule.upserted').at(-1)?.recentRuns, history, 'the existing live list gets the new history');
});

test('schedule run history keeps the last 30 attempts and is removed with the schedule', () => {
  const h = setup();
  const item = h.reminder({ everyMs: hour, catchUp: 'all' });
  h.clock.advance(40 * hour);
  h.scheduler.tick();
  const history = h.scheduler.get(item.id)?.recentRuns;
  assert.equal(history?.length, 30);
  assert.equal(history?.[0].plannedAt, h.clock.now());
  assert.equal(history?.[29].plannedAt, h.clock.now() - 29 * hour);
  assert.equal(h.db.get<{ n: number }>('SELECT count(*) AS n FROM schedule_runs')?.n, 30);
  h.scheduler.remove(item.id);
  assert.equal(h.db.get<{ n: number }>('SELECT count(*) AS n FROM schedule_runs')?.n, 0);
});
