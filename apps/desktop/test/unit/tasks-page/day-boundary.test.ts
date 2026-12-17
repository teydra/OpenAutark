// R71 E+F: the Tasks badge and the task chip read "Later" with the same day boundary as the page – the profile's zone
// (lib/day-store.ts dayZone), not the device's: a request that the page puts under Later is not counted (E), a request
// that is due today in the profile's zone reads "Needs you", not "Open" (F).
// Owns: these assertions only. Never: a DOM or a PC. The device zone is UTC (run with TZ=UTC; the test sets it for itself).

process.env.TZ = 'UTC';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import { calendarWindow } from '../../../src/ui/lib/day-store.ts';
import { forYouCount, todoClock } from '../../../src/ui/lib/store.ts';
import { replaceTasks } from '../../../src/ui/lib/task-map.ts';
import { taskState } from '../../../src/ui/tasks/task-state.ts';

const NOW = Date.parse('2026-12-17T10:00Z');
const asked = (at: string): TaskView => ({
  id: 't', kind: 'todo', title: 'Review', notes: '', status: 'open', assigneeKind: 'human', createdBy: 'ag_mira', priority: 0, ledger: {},
  sort: 0, rev: 1, createdAt: NOW, updatedAt: NOW, at: Date.parse(at), steps: [], progress: { done: 0, total: 0 }, conversationTitle: '', running: false,
});
/** What the person sees for a review asked of them at `at` while their profile zone is `tz`: the badge and the chip. */
function seen(tz: string, at: string) {
  calendarWindow.value = { list: { tz, events: [] } } as never;
  todoClock.value = NOW;
  replaceTasks([[asked(at)]], false);
  return { badge: forYouCount.value, chip: taskState(asked(at), NOW, tz) };
}

test('the badge and the chip use the profile\'s day: 00:30 tomorrow in Vienna is Later, 20:00 today in New York is due', () => {
  const clock = todoClock.value;
  try {
    assert.deepEqual(seen('Europe/Vienna', '2026-12-17T23:30Z'), { badge: 0, chip: 'open' }, 'E: tomorrow in Vienna, though today in UTC');
    assert.deepEqual(seen('America/New_York', '2026-12-18T01:00Z'), { badge: 1, chip: 'needs-you' }, 'F: today in New York, though tomorrow in UTC');
    assert.deepEqual(seen('Europe/Vienna', '2026-12-17T17:00Z'), { badge: 1, chip: 'needs-you' }, 'control: an ordinary request today');
  } finally {
    calendarWindow.value = null; replaceTasks([], false); todoClock.value = clock;
  }
});
