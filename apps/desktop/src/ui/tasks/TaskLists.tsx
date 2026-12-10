// The Tasks page's lists on today (rebuild tasks P5, plan §2.5, 30.11.2026 – they replace "For you", "Waiting on you"
// and "At work"): Needs you n – the cards of what waits on the person (WaitingOnYou.tsx: one answer reaches every task on
// a card) and the person's tasks that need them now (TodoRow.tsx); Yours n – the person's other open tasks, today's first,
// then "Later"; Asked by you n – what the person gave to others, still open or done today, six rows then "All n"
// (09.12.2026, Stanislaus: his asks drowned in Working; the same WorkRow, one row per task); Working n and Waiting n – everyone else's jobs, one row each (WorkRow.tsx); "Done today (n)", closed by
// default and not there while empty ("(0)" under a task just done under Asked by you read as wrong, 10.12.2026), the person's own and everyone else's in the order done – closed it still shows the rows that matter now
// (page-model.ts stillShown: the answer is being written, or waits unread under its dot). ?owner= (an agent's "All tasks") narrows the others'
// work to that one, with a × to show everyone again; "Other" from the quest column narrows the person's lists to tasks
// that are no part of another, with its ×. Before anything was ever loaded the heads carry no count and the empty lines
// say why (shell/connection-line.ts).
// Owns: the sections and their heads. Never: what goes where (page-model.ts pageLists) or a row's markup.

import type { ComponentChildren } from 'preact';
import type { Task } from '../../shared/model/tasks.ts';
import { Icon } from '../lib/ui.tsx';
import { notLoaded } from '../shell/connection-line.ts';
import { hasThreadNews } from '../chat/threads.ts';
import { ASKED_SHOWN, askedShown, stillShown, type PageLists, type WorkRow as Row } from './page-model.ts';
import { askedOpen, clearOwner, doneOpen, otherOnly, toggle } from './page-state.ts';
import { TodoRow } from './TodoRow.tsx';
import { WaitingCards } from './WaitingOnYou.tsx';
import { doerName, WorkRow } from './WorkRow.tsx';

export interface TaskListsProps {
  lists: PageLists;
  index: ReadonlyMap<string, Task>;
  /** The open task (the route's): its row is marked. */
  selected: string | null;
  now: number;
  owner?: string;
}

function Head(props: { title: string; count?: number; children?: ComponentChildren }) {
  return <h3 class="tasks-sec">{props.title} {props.count !== undefined && <span class="tabular">{props.count}</span>}{props.children}</h3>;
}

export function TaskLists(props: TaskListsProps) {
  const { lists, index, now } = props;
  const loading = notLoaded.value; // nothing was ever loaded: no counts, no "nothing here" (shell/connection-line.ts)
  const count = (n: number) => (loading === null ? n : undefined);
  const mine = (task: Task) => {
    const quest = task.parentId ? index.get(task.parentId) : undefined;
    return <TodoRow key={task.id} task={task} quest={quest?.kind === 'quest' ? quest : undefined} now={now} selected={props.selected === task.id} />;
  };
  const theirs = (row: Row) => <WorkRow key={row.task.id} row={row} index={index} now={now} selected={props.selected === row.task.id} />;
  const yours = lists.yours.now.length + lists.yours.later.length;
  const done = doneOpen.value ? lists.done : stillShown(lists.done, hasThreadNews, props.selected);
  const other = otherOnly.value && (
    <span class="tasks-sec-filter">· Other<button type="button" class="task-chip-x" aria-label="Show all" title="Show all" onClick={() => { otherOnly.value = false; }}>×</button></span>
  );
  return (
    <>
      {props.owner && (
        <p class="tasks-owner">
          Only {doerName(props.owner)}'s work
          <button type="button" class="task-chip-x" aria-label="Show everyone's work" title="Show everyone's work" onClick={clearOwner}>×</button>
        </p>
      )}
      <Head title="Needs you" count={count(lists.needs.count)}>{other}</Head>
      <WaitingCards cards={lists.needs.cards} now={now} />
      <ul class="todo-rows" aria-label="Needs you">
        {lists.needs.tasks.map(mine)}
        {!lists.needs.count && <li class="tasks-empty">{loading ?? 'Nothing needs you right now.'}</li>}
      </ul>
      {yours > 0 && (
        <>
          <Head title="Yours" count={count(yours)} />
          <ul class="todo-rows" aria-label="Yours">
            {lists.yours.now.map(mine)}
            {lists.yours.later.length > 0 && <li class="tasks-sec later" aria-hidden="true">Later</li>}
            {lists.yours.later.map(mine)}
          </ul>
        </>
      )}
      {lists.askedByYou.length > 0 && (
        <>
          <Head title="Asked by you" count={count(lists.askedByYou.length)} />
          <ul class="todo-rows work-rows asked-rows" aria-label="Asked by you">{askedShown(lists.askedByYou, askedOpen.value).map((row) => <WorkRow key={row.task.id} row={row} index={index} now={now} selected={props.selected === row.task.id} noCreated />)}</ul>
          {lists.askedByYou.length > ASKED_SHOWN && (
            <button type="button" class={`tasks-fold${askedOpen.value ? ' open' : ''}`} aria-expanded={askedOpen.value} onClick={() => toggle(askedOpen)}>
              <Icon name="caret-right" size={14} />{askedOpen.value ? 'Fewer' : `All ${lists.askedByYou.length}`}
            </button>
          )}
        </>
      )}
      <Head title="Working" count={count(lists.working.length)} />
      <ul class="todo-rows work-rows" aria-label="Working">
        {lists.working.map(theirs)}
        {!lists.working.length && <li class="tasks-empty">{loading ?? `Nobody is working on a task${props.owner ? ' here' : ''} right now.`}</li>}
      </ul>
      {lists.waiting.length > 0 && (
        <>
          <Head title="Waiting" count={count(lists.waiting.length)} />
          <ul class="todo-rows work-rows" aria-label="Waiting">{lists.waiting.map(theirs)}</ul>
        </>
      )}
      {(loading !== null || lists.done.length > 0) && (
        <button type="button" class={`tasks-fold${doneOpen.value ? ' open' : ''}`} aria-expanded={doneOpen.value} onClick={() => toggle(doneOpen)}>
          <Icon name="caret-right" size={14} />Done today{loading === null && ` (${lists.done.length})`}
        </button>
      )}
      {(doneOpen.value || done.length > 0) && <ul class="todo-rows" aria-label="Done today">{done.map((entry) => (entry.row ? theirs(entry.row) : mine(entry.task)))}</ul>}
    </>
  );
}
