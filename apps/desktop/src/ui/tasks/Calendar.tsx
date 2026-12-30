// The calendar beside the to-do list: day, week or month of the person's own calendar, the company's and the connected
// ones, each switched on or off by its chip. Stanislaus 30.12.2026: alone in a company, its calendar is the person's own.
// To-dos with a time stand in it. A click opens a to-do's chat or an entry's form (EventPane.tsx), a click on a free time
// starts a new entry there, a drag moves an own entry.
// Owns: the grid's markup, the click and the drag. Never: the entries' data (lib/day-store.ts) or the calls
// (page-actions.ts).

import { useEffect, useRef } from 'preact/hooks';
import type { CalendarEvent } from '../../shared/model/calendar.ts';
import type { Task } from '../../shared/model/tasks.ts';
import { wallOf } from '../../shared/text/when.ts';
import { isShared } from '../lib/people.ts';
import { Icon, IconButton } from '../lib/ui.tsx';
import { openMeeting } from '../meeting/open-meeting.ts';
import {
  CALENDAR_MODES, chipOf, DAY_MINUTES, dayEntries, headingOf, hhmm, MIN_ENTRY_MINUTES, movable, movedTo, snapped, stepped, weekdayOf, type CalendarMode, type Placed,
} from './calendar-model.ts';
import { setSourceVisible, sources, watchSources } from './calendar-sources.ts';
import { openTask } from './jump.ts';
import { moveRow } from './page-actions.ts';
import type { useCalendar } from './page-data.ts';
import { calendarDate, calendarMode, calendarOff, oneColumn, type Draft } from './page-state.ts';

const HOUR_PX = 40;
const px = (minute: number) => (minute / 60) * HOUR_PX;
const DRAG_TYPE = 'application/x-autark-entry';

interface View {
  rows: CalendarEvent[];
  shared: boolean;
  edit: (draft: Draft) => void;
  zone: string;
  titleOf: (row: CalendarEvent) => string;
  move: (id: string, date: string, minute: number | undefined) => void;
}

function open(view: View, row: CalendarEvent): void {
  if (row.kind === 'todo') return openTask(row.id);
  if (row.meetingId) return openMeeting(row.meetingId); // its time is the meeting's own: changed there
  const { id, ownerId, sourceId, externalId, createdAt } = row;
  view.edit({ entry: { id, ownerId, sourceId, externalId, createdAt } });
}

/** One entry as a button; `grab` is where in it the drag took hold (kept, so it lands where it looks). */
function Entry(props: { view: View; row: CalendarEvent; time?: string; style?: Record<string, string>; short?: boolean }) {
  const { view, row } = props;
  const title = view.titleOf(row);
  const chip = chipOf(row, view.shared);
  return (
    <button type="button" class={`cal-entry ${row.kind}${chip === 'mine' ? '' : chip === 'company' ? ' company' : ' connected'}${row.state === 'done' ? ' done' : ''}${props.short ? ' short' : ''}`}
      style={props.style} title={props.time ? `${props.time} ${title}` : title} draggable={movable(row)}
      onDragStart={(event) => {
        const grab = event.clientY - (event.currentTarget as HTMLElement).getBoundingClientRect().top;
        event.dataTransfer?.setData(DRAG_TYPE, JSON.stringify({ id: row.id, grab }));
      }}
      onClick={(event) => { event.stopPropagation(); open(view, row); }}>
      <span class="cal-entry-title">{title}</span>
      {props.time && <span class="cal-entry-time">{props.time}</span>}
    </button>
  );
}

function dragged(event: DragEvent): { id: string; grab: number } | undefined {
  try { return JSON.parse(event.dataTransfer?.getData(DRAG_TYPE) || '') as { id: string; grab: number }; } catch { return undefined; }
}
const allowDrop = (event: DragEvent) => { if (event.dataTransfer?.types.includes(DRAG_TYPE)) event.preventDefault(); };

/** A drop or click target for a whole day (the month's cells, the all-day row): the time of day stays. */
const wholeDay = (view: View, date: string, onClick: () => void) => ({
  onClick,
  onDragOver: allowDrop,
  onDrop: (event: DragEvent) => { const what = dragged(event); if (what) { event.preventDefault(); view.move(what.id, date, undefined); } },
});

function Month(props: { view: View; days: string[]; month: string; today: string }) {
  const { view } = props;
  return (
    <div class="cal-month">
      {props.days.slice(0, 7).map((date) => <div key={`h${date}`} class="cal-weekday">{weekdayOf(date)}</div>)}
      {props.days.map((date) => {
        const { allDay, timed } = dayEntries(view.rows, date, view.zone);
        const all = [...allDay, ...timed.map((item) => item.row)];
        const showDay = () => { calendarDate.value = date; calendarMode.value = 'day'; };
        return (
          <div key={date} class={`cal-cell${date.startsWith(props.month) ? '' : ' other'}${date === props.today ? ' today' : ''}`}
            {...wholeDay(view, date, () => view.edit({ date, minute: 9 * 60 }))}>
            <button type="button" class="cal-cell-day" onClick={(event) => { event.stopPropagation(); showDay(); }}>{Number(date.slice(8))}</button>
            {all.slice(0, 3).map((row) => <Entry key={row.id} view={view} row={row} />)}
            {all.length > 3 && <button type="button" class="cal-more" onClick={(event) => { event.stopPropagation(); showDay(); }}>+{all.length - 3} more</button>}
          </div>
        );
      })}
    </div>
  );
}

function Column(props: { view: View; date: string; items: Placed[]; nowMinute?: number }) {
  const { view, date } = props;
  const minuteAt = (event: { clientY: number; currentTarget: EventTarget | null }, grab = 0) =>
    snapped(((event.clientY - grab - (event.currentTarget as HTMLElement).getBoundingClientRect().top) / HOUR_PX) * 60);
  return (
    <div class="cal-column" style={{ height: `${px(DAY_MINUTES)}px` }}
      onClick={(event) => view.edit({ date, minute: minuteAt(event) })}
      onDragOver={allowDrop}
      onDrop={(event) => { const what = dragged(event); if (what) { event.preventDefault(); view.move(what.id, date, minuteAt(event, what.grab)); } }}>
      {Array.from({ length: 24 }, (_, hour) => <span key={`h${hour}`} class="cal-line" style={{ top: `${hour * HOUR_PX}px` }} />)}
      {props.nowMinute !== undefined && <span class="cal-now" style={{ top: `${px(props.nowMinute)}px` }} />}
      {props.items.map((item) => (
        <Entry key={item.row.id} view={view} row={item.row} time={`${hhmm(item.from)}–${hhmm(item.to % DAY_MINUTES)}`} short={item.to - item.from < 50}
          style={{ top: `${px(item.from)}px`, height: `${px(Math.max(item.to - item.from, MIN_ENTRY_MINUTES))}px`, left: `${(item.lane / item.lanes) * 100}%`, width: `${100 / item.lanes}%` }} />
      ))}
    </div>
  );
}

function Hours(props: { view: View; days: string[]; today: string; now: number }) {
  const { view, days } = props;
  const scroller = useRef<HTMLDivElement>(null);
  // Also when the one column of a phone turns to the calendar: hidden until then, it had nothing to scroll.
  useEffect(() => { if (scroller.current) scroller.current.scrollTop = px(7 * 60); }, [days.length, oneColumn.value]);
  const entries = days.map((date) => dayEntries(view.rows, date, view.zone));
  const columns = { gridTemplateColumns: `44px repeat(${days.length}, minmax(0, 1fr))` };
  return (
    <div class="cal-hours">
      <div class="cal-head" style={columns}>
        <span />
        {days.map((date, i) => (
          <div key={date} class={`cal-head-day${date === props.today ? ' today' : ''}`} {...wholeDay(view, date, () => view.edit({ date, minute: 9 * 60 }))}>
            <button type="button" class="cal-weekday" onClick={(event) => { event.stopPropagation(); calendarDate.value = date; calendarMode.value = 'day'; }}>
              {weekdayOf(date)} {Number(date.slice(8))}
            </button>
            {entries[i].allDay.map((row) => <Entry key={row.id} view={view} row={row} />)}
          </div>
        ))}
      </div>
      <div class="cal-scroll" ref={scroller}>
        <div class="cal-grid" style={columns}>
          <div class="cal-axis">{Array.from({ length: 24 }, (_, hour) => <span key={hour} style={{ height: `${HOUR_PX}px` }}>{hhmm(hour * 60)}</span>)}</div>
          {days.map((date, i) => <Column key={date} view={view} date={date} items={entries[i].timed} {...(date === props.today ? { nowMinute: wallOf(props.now, view.zone).minutes } : {})} />)}
        </div>
      </div>
    </div>
  );
}

/** Mine · Company · each connected calendar: a chip shows or hides its entries. With one calendar there is nothing to choose
 *  – unless it was switched off before: then its chip is the way back. */
function Chips(props: { shared: boolean }) {
  if (!props.shared && !sources.value.length && !calendarOff.value.has('mine')) return null;
  const toggle = (id: string) => {
    const next = new Set(calendarOff.peek());
    if (!next.delete(id)) next.add(id);
    calendarOff.value = next;
  };
  return (
    <div class="cal-chips">
      {[['mine', 'Mine'], ...(props.shared ? [['company', 'Company']] : [])].map(([id, label]) => (
        <button key={id} type="button" class={`cal-chip ${id}`} aria-pressed={!calendarOff.value.has(id)} onClick={() => toggle(id)}>{label}</button>
      ))}
      {sources.value.map((source) => (
        <button key={source.id} type="button" class="cal-chip connected" aria-pressed={source.visible} title={source.error ?? source.label}
          onClick={() => void setSourceVisible(source, !source.visible)}>
          {source.status !== 'ok' && <Icon name="warning-circle" size={12} />}{source.label}
        </button>
      ))}
    </div>
  );
}

export function Calendar(props: { calendar: ReturnType<typeof useCalendar>; now: number; zone: string; lookup: (id: string) => Task | undefined }) {
  const { zone, now } = props;
  const { mode, date, days, today, view: dayView, list, rows, editing } = props.calendar;
  useEffect(() => watchSources(), []);
  const view: View = {
    rows,
    shared: isShared(),
    edit: (draft) => { editing.value = draft; },
    zone,
    titleOf: (row) => (row.kind === 'todo' ? props.lookup(row.id)?.title ?? list?.tasks.find((task) => task.id === row.id)?.title ?? 'To-do' : row.title || '(no title)'),
    move: (id, day, minute) => {
      const row = rows.find((one) => one.id === id);
      if (!row || !movable(row)) return;
      const to = movedTo(row, day, row.allDay ? 0 : minute, zone);
      if (to.startAt !== row.startAt) void moveRow(row, to.startAt, to.endAt, {}, dayView);
    },
  };
  const show = (next: CalendarMode) => { calendarMode.value = next; };
  return (
    <div class="cal">
      <div class="cal-bar">
        <IconButton icon="caret-left" size="small" label="Previous" onClick={() => { calendarDate.value = stepped(mode, date, -1); }} />
        <button type="button" class="cal-today" onClick={() => { calendarDate.value = null; }}>Today</button>
        <IconButton icon="caret-right" size="small" label="Next" onClick={() => { calendarDate.value = stepped(mode, date, 1); }} />
        <h3 class="cal-title">{headingOf(mode, date)}</h3>
        <div class="cal-modes" role="group" aria-label="View">
          {CALENDAR_MODES.map((one) => <button key={one} type="button" aria-pressed={mode === one} onClick={() => show(one)}>{one[0].toUpperCase() + one.slice(1)}</button>)}
        </div>
        <IconButton icon="plus" size="small" label="New entry" onClick={() => view.edit({ date, minute: 9 * 60 })} />
      </div>
      <Chips shared={view.shared} />
      {mode === 'month' ? <Month view={view} days={days} month={date.slice(0, 7)} today={today} /> : <Hours view={view} days={days} today={today} now={now} />}
    </div>
  );
}
