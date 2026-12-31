// The Tasks page: on the left the person's own to-dos (and what an agent is waiting on them for) with the one input line,
// on the right the calendar, the form of the entry being looked at, or the chat of the to-do that is open. What the agents do
// is on their pages and in the chats, not here. In a narrow place (phone, side pane) one column, switched at the top.
// Owns: the page's layout and what it hands its parts. Never: data of its own (lib/task-map.ts, lib/day-store.ts).

import { useEffect } from 'preact/hooks';
import { endOfToday } from '../../shared/model/todo-later.ts';
import { wallOf, wallTime } from '../../shared/text/when.ts';
import { dayClock, dayZone } from '../lib/day-store.ts';
import { Header } from '../lib/header.tsx';
import { route } from '../lib/router.ts';
import { isMobile, todoClock } from '../lib/store.ts';
import { finishedTasks, taskViews } from '../lib/task-map.ts';
import { Icon } from '../lib/ui.tsx';
import { NotLoaded } from '../shell/NotLoaded.tsx';
import { Calendar } from './Calendar.tsx';
import { EventPane } from './EventPane.tsx';
import { useCalendar, watchFinished } from './page-data.ts';
import { myLists } from '../../shared/model/person-lists.ts';
import { doneOpen, lineOf, oneColumn, type PageScope } from './page-state.ts';
import { TaskChat } from './TaskChat.tsx';
import { TaskInput } from './TaskInput.tsx';
import { TodoRow } from './TodoRow.tsx';
import { unsentTasks } from './unsent-tasks.ts';
import { TaskWatches } from './TaskWatches.tsx';
import { WaitingRows } from './WaitingRows.tsx';

function Switch() {
  return (
    <div class="tasks-switch" role="group" aria-label="Show">
      {([['list', 'To-dos'], ['calendar', 'Calendar']] as const).map(([id, label]) => (
        <button key={id} type="button" aria-pressed={oneColumn.value === id} onClick={() => { oneColumn.value = id; }}>{label}</button>
      ))}
    </div>
  );
}

/** `task`: the open to-do, whose chat stands in the calendar's place. */
export function TasksPage(props: { scope?: PageScope; task?: string }) {
  const scope = props.scope ?? 'main';
  void todoClock.value; void dayClock.value; // re-read when either clock moves
  const now = Date.now();
  const zone = dayZone.value;
  const today = wallOf(now, zone).date;
  const dayStart = wallTime(today, 0, zone);
  const dayEnd = endOfToday(now, zone);
  useEffect(() => watchFinished(dayStart), [dayStart]);
  const index = taskViews.value;
  const openId = route.value.view === 'tasks' ? route.value.task : undefined;
  const { todo, later, done } = myLists(index.values(), finishedTasks.value, now, dayStart, dayEnd);
  const rows = (tasks: typeof todo, label: string) => <ul class="todo-rows" aria-label={label}>{tasks.map((task) => <TodoRow key={task.id} task={task} now={now} open={task.id === openId} />)}</ul>;
  const calendar = useCalendar(today, zone);
  const side = calendar.editing.value !== null;
  return (
    <div class="tasks-page" data-view={props.task ? 'task' : side ? 'calendar' : oneColumn.value}>
      {scope === 'main' && !isMobile.value && <Header zone="main" class="tasks-header" title="Tasks" />}
      <Switch />
      <div class="tasks-cols">
        <section class="tasks-list" aria-label="To-dos">
          <TaskInput scope={scope} />
          <WaitingRows />
          {rows(todo, 'To do')}
          {!todo.length && !lineOf(scope).aside.value && !unsentTasks.value.length && <p class="tasks-empty"><NotLoaded>Nothing to do.</NotLoaded></p>}
          {later.length > 0 && <><h3 class="tasks-sec">Later</h3>{rows(later, 'Later')}</>}
          <TaskWatches />
          {done.length > 0 && (
            <>
              <button type="button" class="tasks-sec toggle" aria-expanded={doneOpen.value} onClick={() => { doneOpen.value = !doneOpen.value; }}>
                <Icon name={doneOpen.value ? 'caret-down' : 'caret-right'} size={11} />Done today <span class="tabular">{done.length}</span>
              </button>
              {doneOpen.value && rows(done, 'Done today')}
            </>
          )}
        </section>
        {props.task ? <div class="tasks-side"><TaskChat taskId={props.task} /></div> : (
          <aside class="tasks-side" aria-label="Calendar">
            <EventPane zone={zone} editing={calendar.editing} row={calendar.row} />
            <Calendar calendar={calendar} now={now} zone={zone} lookup={(id) => index.get(id)} />
          </aside>
        )}
      </div>
    </div>
  );
}
