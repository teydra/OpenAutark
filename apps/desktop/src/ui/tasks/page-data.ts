// The Tasks page's data in the client: what finished since the start of today, and the calendar rows of the range on
// screen. All tasks come from the window's one task map (lib/task-map.ts) – this file keeps no copy.
// Owns: when the finished window loads and the calendar view's mount. Never: renders or polls.

import { computed, effect, signal } from '@preact/signals';
import { useEffect, useLayoutEffect, useMemo } from 'preact/hooks';
import type { TaskView } from '../../shared/model/tasks.ts';
import { calendarWindow, createDayView, dayRange, daySession, loadDay } from '../lib/day-store.ts';
import { readsLocal } from '../lib/local-store.ts';
import { isShared } from '../lib/people.ts';
import { rpc } from '../lib/rpc.ts';
import { can, session } from '../lib/session.ts';
import { putTasks, setFinishedWindow } from '../lib/task-map.ts';
import { chipOf, daysOf } from './calendar-model.ts';
import { sources } from './calendar-sources.ts';
import { calendarDate, calendarMode, calendarOff, type Draft } from './page-state.ts';

/**
 * The calendar rows of `days` days from `first`. Electron mounts its own window for them (retired at unmount); the other
 * clients load their one shared window.
 */
export function useCalendarRange(first: string, days: number, zone: string) {
  const owner = daySession ? daySession.value : null;
  const range = useMemo(() => dayRange(first, zone, days), [first, days, zone]);
  const view = useMemo(() => daySession ? createDayView(range, owner) : undefined, [owner, range]);
  useLayoutEffect(() => view?.mount(), [view]);
  useEffect(() => { if (!daySession) void loadDay(range); }, [range]);
  const shown = view?.window ?? calendarWindow;
  const rows = useMemo(() => computed(() => {
    const window = shown.value;
    if (!window || window.from !== range.from || window.to !== range.to || (view ? !view.current() : !can('calendar.list'))) return [];
    const hidden = new Set(sources.value.filter((source) => !source.visible).map((source) => source.id));
    const shared = isShared();
    return window.list.events.filter((row) => row.startAt < range.to && row.endAt > range.from
      && !calendarOff.value.has(chipOf(row, shared)) && !hidden.has(row.sourceId));
  }), [range, view]);
  return { range, view, window: shown.value, rows };
}

/** The grid and form share one mounted range. A new draft needs no existing row. */
export function useCalendar(today: string, zone: string) {
  const mode = calendarMode.value;
  const date = calendarDate.value ?? today;
  const days = daysOf(mode, date);
  const { range, view, window, rows } = useCalendarRange(days[0], days.length, zone);
  const owner = session.value;
  const editing = useMemo(() => signal<Draft | null>(null), [range, view, owner]);
  const selected = useMemo(() => computed(() => {
    const entry = editing.value?.entry;
    return entry && rows.value.find((row) => row.kind === 'event' && row.id === entry.id && row.ownerId === entry.ownerId
      && row.sourceId === entry.sourceId && row.externalId === entry.externalId && row.createdAt === entry.createdAt);
  }), [editing, rows]);
  // Forget a lost selection even if its id returns before Preact's next render.
  useLayoutEffect(() => effect(() => {
    const draft = editing.value;
    if (draft && (session.value !== owner || (draft.entry && !selected.value))) editing.value = null;
  }), [editing, selected, owner]);
  return { mode, date, days, today, view, list: window?.list, rows: rows.value, editing, row: selected.value };
}

/** The finished tasks of the person's today: once when the day starts (a reload brings them again). */
export function watchFinished(since: number): void {
  if (!setFinishedWindow(since) || !can('tasks.list') || readsLocal()) return;
  rpc.call('tasks.list', { status: ['done', 'dropped'], completedSince: since, includeSteps: true, limit: 500 })
    .then((list: TaskView[]) => putTasks(list), () => undefined); // keep what is shown; the next reload asks again
}
