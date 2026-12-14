// The Tasks page's data in the client (Quests round 20.11.2026): every task the page can show by id, what finished since
// the start of today, and which tasks a turn runs on right now. Einfach-Runde 2 (point 14, 30.11.2026): all of it is
// computed from the window's one task map (lib/task-map.ts) – this file keeps no task of its own; the finished window
// is loaded into that map once per day here and again with every reload (store.loadAll asks for it with the snapshot) – not in a
// phone app, whose local store holds what finished in its window (phone-local 02.12.2026).
// Owns: the page's selectors and when the finished window loads. Never: a copy of a task, renders, or polls.

import { computed } from '@preact/signals';
import { useLayoutEffect, useMemo } from 'preact/hooks';
import { createDayView, dayRange, daySession } from '../lib/day-store.ts';
import type { Task, TaskView } from '../../shared/model/tasks.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { readsLocal } from '../lib/local-store.ts';
import { activity } from '../lib/store.ts';
import { finishedTasks, putTasks, setFinishedWindow, taskViews, tasks } from '../lib/task-map.ts';
import { lineDays, windowSpan } from './day-strip.ts';
import { shiftDate } from './when-text.ts';

/** Fixed for this page's runtime. Electron selects an empty window during render and retires it at unmount,
 *  before a pending frame can land. Equal ranges in different mounts never share a destination. */
export function useDayView(first: string | undefined, days: number, zone: string, selection: readonly unknown[]) {
  if (!daySession) return undefined;
  const owner = daySession.value;
  const view = useMemo(() => first ? createDayView(dayRange(first, zone, days), owner) : undefined, [owner, first, days, zone, ...selection]);
  useLayoutEffect(() => view?.mount(), [view]);
  return view;
}

/** Electron keeps the selection's normal week and preview while the strip pages independently.
 *  Only dots outside that window need another bounded range through the same mounted reader. */
export function usePageDays(date: string, today: string, days: readonly string[], zone: string, selection: readonly unknown[]) {
  const span = windowSpan(date, today, daySession ? lineDays(date, days.length, null) : days);
  const view = useDayView(span.first, span.days, zone, [date, today, ...selection]);
  const outside = view && (days[0] < span.first || days[days.length - 1] >= shiftDate(span.first, span.days));
  const strip = useDayView(outside ? days[0] : undefined, days.length, zone, [view]);
  return { span, view, stripRows: strip?.window.value?.list.events };
}

/** Tasks finished (done or dropped) since the window's start, every level – Done today, a quest's done to-dos, the AI's day. */
export const finished = finishedTasks;

/** The finished window of the person's today: its tasks once when the day starts (a reload brings them again). */
export function watchFinished(since: number): void {
  if (!setFinishedWindow(since) || !can('tasks.list') || readsLocal()) return;
  rpc.call('tasks.list', { status: ['done', 'dropped'], completedSince: since, includeSteps: true, limit: 500 })
    .then((list: TaskView[]) => putTasks(list), () => undefined); // keep what is shown; the next reload asks again
}

/** Every task the page can show, by id (the one map's views: a quest's steps are its rows by parentId). */
export const taskIndex = computed<ReadonlyMap<string, Task>>(() => taskViews.value);

/** The tasks a turn runs on right now (the live activity). */
export const runningTasks = computed(() => {
  const ids = new Set<string>();
  for (const run of activity.value) if (run.taskId) ids.add(run.taskId);
  for (const task of tasks.value) if (task.running) ids.add(task.id);
  return ids;
});
