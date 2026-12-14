// The Tasks page – the work surface (Quests round 20.11.2026; owner 19.11.2026: "das alles in einen bringen"; rebuild
// tasks P5, plan §2.4–2.6, 30.11.2026): one page instead of My day and Work. Its head is the day line (owner 23.11.2026,
// DayLine.tsx): ‹ the days as circles ›, a small month, and Day | Week (one column: Tasks | Calendar as two symbols). The
// list on today: "Next" (the next appointments, DayPreview.tsx), the one field ("What should be done?" – TaskInput.tsx,
// nothing to choose in it), on a phone or in the side pane the quests as chips, and the lists
// by state – Needs you · Yours · Asked by you · Working · Waiting · Done today (TaskLists.tsx, page-model.ts pageLists); on another day
// that day's lines instead (a past day only to read: no field, the calendar takes no clicks or drags). Beside it the
// calendar – the list never moves. The view and the chosen day stay across a switch to the chats (page-state.ts
// settleKept / keepView). One column (a phone, the side pane, a narrow window) shows the list or the calendar. The main
// zone's day lives in the route's ?date= and is kept in page-state.ts, the pane's in the pane. The quest column is the
// sidebar on a computer (QuestNav.tsx). The phone's Tasks tab is this page.
// 04.12.2026: the owner removed "+ Task with parts" (chips and quest column); the receiver decides whether a line needs parts.
// 04.12.2026 (owner: a task opens as the normal chat): the page is list + calendar only – an open task is its room's chat
// in the main zone (shell/views.ts TaskChat; from the side pane too); the open task's row stays marked.
// Owns: the page's layout and what it hands its parts. Never: data of its own (page-data.ts, lib/store.ts,
// lib/day-store.ts) or the parts' markup.

import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Task } from '../../shared/model/tasks.ts';
import { wallOf, wallTime } from '../../shared/text/when.ts';
import { calendarWindow, dayClock, dayRange, daySession, dayZone, loadDay } from '../lib/day-store.ts';
import { useContextMenu } from '../lib/context-menu.tsx';
import { Header } from '../lib/header.tsx';
import { isMobile, todoClock, todos } from '../lib/store.ts';
import { hiddenSources, watchSources } from './calendar-sources.ts';
import { DayLine } from './DayLine.tsx';
import { DraftCards } from './DraftCard.tsx';
import { useInterruptedDrafts } from './use-drafts.ts';
import { busyDays, dayAgenda, nextUp } from './day-preview.ts';
import { DayList, NextUp } from './DayPreview.tsx';
import { lineDays } from './day-strip.ts';
import { waitingCards } from '../../shared/model/waiting-cards.ts';
import { finished, runningTasks, taskIndex, usePageDays, watchFinished } from './page-data.ts';
import { childrenOf, pageLists, questLines, type QuestLine } from './page-model.ts';
import { openTask } from './jump.ts';
import { calendarSpan, followRouteDay, keepView, linePaged, oneColumn, otherOnly, routePart, settleKept, shownDay, type PageScope } from './page-state.ts';
import { ensureSchedules, schedules } from './schedules.ts';
import { TaskCalendar } from './TaskCalendar.tsx';
import { TaskInput } from './TaskInput.tsx';
import { TaskLists } from './TaskLists.tsx';
import { searchHits, searchState, taskSearch, useFound } from './task-search.ts';
import { taskMenu } from './task-menu.ts';
import { TodoRow } from './TodoRow.tsx';
import { shiftDate } from './when-text.ts';
import { asView } from './work-model.ts';

/** Wide enough for the list and the calendar side by side. */
const WIDE_PX = 720;

function useWide(root: { current: HTMLElement | null }, allowed: boolean): boolean {
  const [wide, setWide] = useState(allowed);
  useEffect(() => {
    const el = root.current;
    if (!el || !allowed) { setWide(false); return; }
    const measure = () => setWide(el.clientWidth >= WIDE_PX);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [allowed]);
  return wide;
}

/** A quest as a chip: a click opens it, a long press or right-click its menu (task-menu.ts). */
function QuestChip(props: { line: QuestLine }) {
  const { line } = props;
  const menu = useContextMenu(() => taskMenu(asView(line.quest)));
  return (
    <button type="button" class="quest-chip" title={line.quest.title} style={{ '--qc': `var(--wf-c${line.hue})` }} onClick={() => openTask(line.quest.id)} {...menu}>
      <span class="task-dot" aria-hidden="true" />
      <span class="quest-chip-label">{line.quest.title}</span>
    </button>
  );
}

/** On a phone and in the pane (no quest column): the quests with the person's to-dos as chips, and Other. */
function QuestChips(props: { index: ReadonlyMap<string, Task> }) {
  const lists = questLines(props.index);
  return (
    <div class="quest-chips">
      {lists.withYou.map((line) => <QuestChip key={line.quest.id} line={line} />)}
      {lists.other > 0 && <button type="button" class="quest-chip" aria-pressed={otherOnly.value} onClick={() => { otherOnly.value = !otherOnly.value; }}>Other</button>}
    </div>
  );
}

/** While the search holds words: what it finds, in place of the lists. */
function Found(props: { index: ReadonlyMap<string, Task>; selected: string | null; now: number }) {
  const query = taskSearch.value.query;
  const hits = searchHits(props.index.values(), useFound(query), query);
  return (
    <>
      <h3 class="tasks-sec">Found <span class="tabular">{hits.length}</span></h3>
      <ul class="todo-rows" aria-label="Found">
        {hits.map((task) => {
          const quest = task.parentId ? props.index.get(task.parentId) : undefined;
          return <TodoRow key={task.id} task={task} quest={quest?.kind === 'quest' ? quest : undefined} now={props.now} selected={props.selected === task.id} />;
        })}
        {!hits.length && <li class="tasks-empty">Nothing found.</li>}
      </ul>
    </>
  );
}

export function TasksPage(props: { scope?: PageScope }) {
  const scope = props.scope ?? 'main';
  const root = useRef<HTMLDivElement>(null);
  const phone = isMobile.value;
  const wide = useWide(root, !phone && scope === 'main');
  void todoClock.value; void dayClock.value; // re-read when either clock moves
  const now = Date.now();
  const zone = dayZone.value;
  const today = wallOf(now, zone).date;
  settleKept(today);
  const routeDay = scope === 'main' ? routePart().date : undefined;
  useEffect(() => { if (routeDay) followRouteDay(); }, [routeDay]);
  const date = shownDay(scope) ?? today;
  const [count, setCount] = useState(5);
  const days = lineDays(date, count, linePaged[scope].value);
  useEffect(() => { if (scope === 'main') keepView(today); }, [scope, today, date, oneColumn.value]);
  const dayStart = wallTime(today, 0, zone);
  const dayEnd = wallTime(shiftDate(today, 1), 0, zone);
  useEffect(() => watchFinished(dayStart), [dayStart]);
  useEffect(() => { ensureSchedules(); return watchSources(); }, []);
  const mode = daySession && (wide ? calendarSpan.value : oneColumn.value);
  const { span, view, stripRows } = usePageDays(date, today, days, zone, [scope, wide, mode]);
  useEffect(() => { // the shown day's week (the day and week views), the line's days (dots) and on today the next two (Next)
    if (view) return;
    const range = dayRange(span.first, zone, span.days);
    const window = calendarWindow.peek();
    if (!window || window.from > range.from || window.to < range.to) void loadDay(range);
  }, [span.first, span.days, zone]);

  const index = taskIndex.value;
  const drafts = useInterruptedDrafts(scope);
  const children = useMemo(() => childrenOf(index), [index]);
  const cards = useMemo(() => waitingCards(new Map([...todos.value, ...index.values()].map((task) => [task.id, task])).values(), now), [index, todos.value, Math.floor(now / 60_000)]);
  const selected = routePart().task ?? null; // the open task (its chat in the main zone): its row is marked
  const owner = scope === 'main' ? routePart().owner : undefined;
  const lists = useMemo(() => pageLists({
    index, todos: todos.value, finished: finished.value, cards, running: runningTasks.value, schedules: schedules.value, now, dayStart, dayEnd,
    otherOnly: otherOnly.value, children, ...(owner ? { owner } : {}),
  }), [index, todos.value, finished.value, cards, runningTasks.value, schedules.value, Math.floor(now / 60_000), dayStart, dayEnd, otherOnly.value, children, owner]);
  const windowList = (view?.window ?? calendarWindow).value?.list;
  const windowTasks = windowList?.tasks;
  const lookup = (id: string) => index.get(id) ?? windowTasks?.find((task) => task.id === id);
  const rows = windowList?.events ?? [];
  const past = date < today;
  const onToday = date === today;

  const searching = scope === 'main' && taskSearch.value.query.trim() !== '';
  const calendar = (
    <TaskCalendar view={view} scope={scope} date={date} today={today} span={wide ? calendarSpan.value : 'day'} lookup={lookup} hidden={hiddenSources.value} now={now} readOnly={past} todayButton={!wide} />
  );
  const list = (
    <section class="tasks-list" aria-label="Tasks">
      {!past && !searching && <DraftCards drafts={drafts} scope={scope} now={now} />}
      {onToday && !searching && <NextUp lines={nextUp(rows, now, zone, lookup, hiddenSources.value)} wide={wide} />}
      {!past && <TaskInput scope={scope} />}
      {(phone || scope === 'pane') && <QuestChips index={index} />}
      {searching ? <Found index={index} selected={selected} now={now} /> : !onToday ? (
        <DayList scope={scope} date={date} today={today} lines={dayAgenda(rows, windowList?.agentRuns ?? [], date, zone, lookup, hiddenSources.value)} />
      ) : (
        <TaskLists lists={lists} index={index} selected={selected} now={now} {...(owner ? { owner } : {})} />
      )}
    </section>
  );
  const head = <DayLine view={view} scope={scope} date={date} today={today} days={days} busy={busyDays(stripRows ?? rows, days, zone, hiddenSources.value)} wide={wide} onCount={setCount} />;
  return (
    <div ref={root} class={`tasks-page${wide ? ' wide' : ' narrow'}${scope === 'pane' ? ' in-pane' : ''}`}>
      {scope === 'main' && !phone ? <Header zone="main" class="tasks-header" title={head} search={searchState()} /> : <div class="tasks-toolbar">{head}</div>}
      <div class="tasks-cols">
        {wide ? <>{list}<aside class="tasks-side" aria-label="Calendar">{calendar}</aside></>
          : oneColumn.value === 'calendar' ? <div class="tasks-side single">{calendar}</div> : list}
      </div>
    </div>
  );
}
