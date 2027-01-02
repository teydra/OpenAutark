// The person's to-dos and time (src/ui/tasks/todo-time.ts; one "when", the to-do's `at`): the "Later" choices (in 10
// minutes, in 1 hour, tomorrow at the start of work – before 04:00 "tomorrow" is the coming morning), the next moment
// the For-you list reads differently by time alone (a time passing, a timer coming within 12 h, midnight), and the
// store's badge (store.forYouCount): what needs the person now, never "Later", following the For-you clock.
// Owns: these assertions only. Never: the DOM, rpc or real timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import { LATER_MS } from '../../../src/shared/model/todo-later.ts';
import { forYouCount, todoClock } from '../../../src/ui/lib/store.ts';
import { replaceTasks } from '../../../src/ui/lib/task-map.ts';
import { clockText } from '../../../src/ui/tasks/when-text.ts';
import { HOUR_MS, MINUTE_MS, nextListChange, nextMorning, snoozeChoices } from '../../../src/ui/tasks/todo-time.ts';

const NOW = new Date(2026, 9, 20, 16, 55, 0).getTime(); // local time, 16:55
let seq = 0;

function todo(patch: Partial<TaskView> = {}): TaskView {
  seq++;
  return {
    id: `task_${seq}`, kind: 'todo', title: `To-do ${seq}`, notes: '', status: 'open', assigneeKind: 'human', createdBy: 'ag_ava', priority: 0,
    ledger: {}, sort: seq, rev: 1, createdAt: NOW - 1000 * seq, updatedAt: NOW, steps: [], progress: { done: 0, total: 0 }, conversationTitle: '', running: false,
    ...patch,
  };
}

const timer = (at: number) => todo({ widget: { type: 'timer', label: 'Stretch' }, at });

test('"Later" tomorrow reads the profile zone, never the device zone, and never offers a time that has passed', () => {
  const at = (iso: string) => Date.parse(iso);
  const vienna = snoozeChoices(at('2026-12-17T10:00Z'), '08:00', 'Europe/Vienna')[2];
  assert.equal(vienna.until, at('2026-12-18T07:00Z'), '08:00 in Vienna (UTC+1), not 08:00 on this device');
  assert.equal(vienna.label, 'Tomorrow 08:00');
  assert.equal(nextMorning(at('2026-12-17T03:30Z'), '02:00', 'UTC'), at('2026-12-18T02:00Z'), 'the start already passed this night: the next date');
  assert.equal(nextMorning(at('2026-12-17T01:59:30Z'), '02:00', 'UTC'), at('2026-12-18T02:00Z'), 'less than a minute away: the next date');
  assert.equal(nextMorning(at('2026-12-17T01:00Z'), '08:00', 'UTC'), at('2026-12-17T08:00Z'), 'the coming morning still works');
  assert.equal(nextMorning(at('2026-03-28T10:00Z'), '08:00', 'Europe/Vienna'), at('2026-03-29T06:00Z'), 'across the spring clock change (UTC+2 on the 29th)');
});
test('the badge: what needs the person now – overdue, rung, asked by someone else –, never Later, following the clock', () => {
  const asked = todo();
  const own = todo({ createdBy: 'human' });
  const far = timer(NOW + LATER_MS + HOUR_MS);
  const overdue = todo({ createdBy: 'human', at: NOW - MINUTE_MS });
  const before = { clock: todoClock.value };
  try {
    todoClock.value = NOW;
    replaceTasks([[asked, own, far, overdue]], false); // For you is computed from the window's one task map
    assert.equal(forYouCount.value, 2, 'the asked one and the overdue one');
    todoClock.value = far.at! + 1;
    assert.equal(forYouCount.value, 3, 'the timer rang');
  } finally {
    replaceTasks([], false);
    todoClock.value = before.clock;
  }
});
