// The Tasks page's data in the client: what finished since the start of today, and the calendar rows of the range on
// screen. All tasks come from the window's one task map (lib/task-map.ts) – this file keeps no copy.
// Owns: when the finished window loads and the calendar view's mount. Never: renders or polls.

import { useEffect, useLayoutEffect, useMemo } from 'preact/hooks';
import type { TaskView } from '../../shared/model/tasks.ts';
import { calendarWindow, createDayView, dayRange, daySession, loadDay, type CalendarWindow, type DayView } from '../lib/day-store.ts';
import { readsLocal } from '../lib/local-store.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { putTasks, setFinishedWindow } from '../lib/task-map.ts';

/**
 * The calendar rows of `days` days from `first`. Electron mounts its own window for them (retired at unmount); the other
 * clients load their one shared window.
 */
export function useCalendarRange(first: string, days: number, zone: string): { window: CalendarWindow | null; view: DayView | undefined } {
  const owner = daySession ? daySession.value : null;
  const view = useMemo(() => daySession ? createDayView(dayRange(first, zone, days), owner) : undefined, [owner, first, days, zone]);
  useLayoutEffect(() => view?.mount(), [view]);
  useEffect(() => { if (!daySession) void loadDay(dayRange(first, zone, days)); }, [first, days, zone]);
  return { window: view ? view.window.value : calendarWindow.value, view };
}

/** The finished tasks of the person's today: once when the day starts (a reload brings them again). */
export function watchFinished(since: number): void {
  if (!setFinishedWindow(since) || !can('tasks.list') || readsLocal()) return;
  rpc.call('tasks.list', { status: ['done', 'dropped'], completedSince: since, includeSteps: true, limit: 500 })
    .then((list: TaskView[]) => putTasks(list), () => undefined); // keep what is shown; the next reload asks again
}
