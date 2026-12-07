// The Tasks page's lists on today (rebuild tasks P5, plan §2.5, 30.11.2026 – they replace "For you", "Waiting on you"
// and "At work"): Needs you n – the cards of what waits on the person (WaitingOnYou.tsx: one answer reaches every task on
// a card) and the person's tasks that need them now (TodoRow.tsx); Yours n – the person's other open tasks, today's first,
// then "Later"; Working n and Waiting n – everyone else's jobs, one row each (WorkRow.tsx); "Done today (n)", closed by
// default, the person's own and everyone else's in the order done. ?owner= (an agent's "All tasks") narrows the others'
// work to that one, with a × to show everyone again; "Other" from the quest column narrows the person's lists to tasks
// that are no part of another, with its ×. Before anything was ever loaded the heads carry no count and the empty lines
// say why (shell/connection-line.ts).
// Owns: the sections and their heads. Never: what goes where (page-model.ts pageLists) or a row's markup.

import { t } from '../lib/i18n.ts';
import type { ComponentChildren } from 'preact';
import type { Task } from '../../shared/model/tasks.ts';
import { Icon } from '../lib/ui.tsx';
import { notLoaded } from '../shell/connection-line.ts';
import type { PageLists, WorkRow as Row } from './page-model.ts';
import { clearOwner, doneOpen, otherOnly, toggle } from './page-state.ts';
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
  const other = otherOnly.value && (
    <span class="tasks-sec-filter">· Other<button type="button" class="task-chip-x" aria-label={t('tasks.showAll')} title={t('tasks.showAll')} onClick={() => { otherOnly.value = false; }}>×</button></span>
  );
  return (
    <>
      {props.owner && (
        <p class="tasks-owner">
          {t('tasks.only')} {doerName(props.owner)}'s work
          <button type="button" class="task-chip-x" aria-label={t('tasks.allWork')} title={t('tasks.allWork')} onClick={clearOwner}>×</button>
        </p>
      )}
      <Head title={t('tasks.needsYou')} count={count(lists.needs.count)}>{other}</Head>
      <WaitingCards cards={lists.needs.cards} now={now} />
      <ul class="todo-rows" aria-label={t('tasks.needsYou')}>
        {lists.needs.tasks.map(mine)}
        {!lists.needs.count && <li class="tasks-empty">{loading ?? t('tasks.nothingNeedsYou')}</li>}
      </ul>
      {yours > 0 && (
        <>
          <Head title={t('tasks.yours')} count={count(yours)} />
          <ul class="todo-rows" aria-label={t('tasks.yours')}>
            {lists.yours.now.map(mine)}
            {lists.yours.later.length > 0 && <li class="tasks-sec later" aria-hidden="true">{t('tasks.later')}</li>}
            {lists.yours.later.map(mine)}
          </ul>
        </>
      )}
      <Head title={t('tasks.working')} count={count(lists.working.length)} />
      <ul class="todo-rows work-rows" aria-label={t('tasks.working')}>
        {lists.working.map(theirs)}
        {!lists.working.length && <li class="tasks-empty">{loading ?? `Nobody is working on a task${props.owner ? ' here' : ''} right now.`}</li>}
      </ul>
      {lists.waiting.length > 0 && (
        <>
          <Head title={t('tasks.waiting')} count={count(lists.waiting.length)} />
          <ul class="todo-rows work-rows" aria-label={t('tasks.waiting')}>{lists.waiting.map(theirs)}</ul>
        </>
      )}
      <button type="button" class={`tasks-fold${doneOpen.value ? ' open' : ''}`} aria-expanded={doneOpen.value} onClick={() => toggle(doneOpen)}>
        <Icon name="caret-right" size={14} />{t('tasks.doneToday')}{loading === null && ` (${lists.done.length})`}
      </button>
      {doneOpen.value && <ul class="todo-rows" aria-label={t('tasks.doneToday')}>{lists.done.map((entry) => (entry.row ? theirs(entry.row) : mine(entry.task)))}</ul>}
    </>
  );
}
