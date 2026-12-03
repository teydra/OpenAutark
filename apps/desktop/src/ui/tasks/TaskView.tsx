// A task's view on the Tasks page, where the calendar was (on a phone and in one column a view of its own with ×) –
// rebuild tasks P5 (plan §2.5–2.6, 30.11.2026): one view for every task, a lone one, one with parts or a part (it was
// TodoDetail.tsx and QuestDetail.tsx). Its top row: the task it is a part of (a click opens that one), ⋯ – the person's
// own to-do's menu (todo-menu.ts) or the task's (task-menu.ts: Rename…, Give to…, Resume, Done, Drop, Delete) – and ×.
// Its head, scrolling by itself above the log: the title (15 px, edited in place – TaskEdit.tsx), who has it and its
// state, the person's time chip, Important, Only me, how it repeats, when it was made and since when it is stuck, "Done
// when …", its parts done of all with the AI's time this week, the notes (Markdown; headings never larger than the
// title), its checklist (TaskPlan.tsx – an item handed to an owner), Run again on a finished one, the person's tool
// (TodoWidget.tsx – an ask opens at its question), its parts with their owners and waits (each opens its own view) and
// the next note its agents left themselves. Under it the log fills the rest: the task's room (chat/TaskThread.tsx – one
// log per task, a part's earlier lines folded, asks standing where they were asked, the live bar of whoever works) with
// the same field at its bottom, "Write in this task…" – a line there goes to the task's owner; @name reaches anyone else.
// Owns: the view's frame, head and parts. Never: the tool's body, the log's lines, editing (TaskEdit.tsx) or loading.

import { useState } from 'preact/hooks';
import type { Schedule, Task, TaskView as View } from '../../shared/model/tasks.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { wallOf, wallTime } from '../../shared/text/when.ts';
import { Markdown } from '../blocks/markdown.tsx';
import { TaskThread } from '../chat/TaskThread.tsx';
import { repeatWords } from '../chat/composer/schedule-rule.ts';
import { openContextMenu, useContextMenu } from '../lib/context-menu.tsx';
import { dayZone } from '../lib/day-store.ts';
import type { MenuSection } from '../lib/popover.tsx';
import { can } from '../lib/session.ts';
import { agentName } from '../lib/store.ts';
import { EmptyState, Icon, IconButton, Spinner } from '../lib/ui.tsx';
import { weekOf } from './calendar-model.ts';
import { runAgain } from './page-actions.ts';
import { taskIndex } from './page-data.ts';
import { partsBesideChecklist, readChecklist } from '../../shared/model/task-plan.ts';
import { doerOf, isMine, nextNote, questChoices, questHue, questProgress } from './page-model.ts';
import { openDetail, type PageScope } from './page-state.ts';
import { useWeekTime } from './quest-runs.ts';
import { taskMenu } from './task-menu.ts';
import { TimeChip, TitleEdit } from './TaskEdit.tsx';
import { PlanSummary, TaskPlan } from './TaskPlan.tsx';
import { todoMenu } from './todo-menu.ts';
import { todoLabel } from './todo-model.ts';
import { letGoOfTake, todoHandlers, TodoWidget } from './TodoWidget.tsx';
import { ageOf, stateLine, waitingLine } from './waiting.ts';
import { doneText, minutesText, momentText, whenOf } from './when-text.ts';
import { asView } from './work-model.ts';
import { doerName } from './WorkRow.tsx';

/** "History" over the log, with who started the task and when (the one fact the log does not hold). */
function HistoryHead(props: { task: Task; now: number }) {
  const { task } = props;
  const who = task.createdBy === HUMAN_ID ? 'you' : agentName(task.createdBy);
  return <h4 class="detail-label">History<span class="detail-created">Started by {who} · {momentText(task.createdAt, props.now, dayZone.value)}</span></h4>;
}

/** "Created on Thu 26 Nov 21:20 · Stuck since …" under the head of unfinished work (Mika's S9 review 27.11.2026). */
function TaskAge(props: { task: Task; now: number }) {
  const { task } = props;
  if (task.status === 'done' || task.status === 'dropped') return null;
  const age = ageOf(task, props.now, dayZone.value);
  return <p class="detail-age">{age.created}{age.stuck && <> · <span class="late">{age.stuck}</span></>}</p>;
}

/** The top row: the task it is a part of (or "Task"), ⋯ with its menu, and ×. */
function DetailTop(props: { scope: PageScope; parent?: Task; menu?: () => MenuSection[]; onClose: () => void }) {
  const { parent, menu } = props;
  return (
    <div class="detail-top">
      {parent
        ? <button type="button" class="detail-quest" style={{ '--qc': `var(--wf-c${questHue(parent.id)})` }} onClick={() => openDetail(props.scope, parent.id)}>
            <span class="task-dot" aria-hidden="true" /><span class="detail-quest-text">{parent.title}</span>
          </button>
        : <span class="detail-quest plain"><span class="detail-quest-text">Task</span></span>}
      <span class="detail-gap" />
      {menu && <IconButton icon="dots-three" size="small" label="More" aria-haspopup="menu" onClick={(event) => {
        const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
        openContextMenu(box.right, box.bottom, menu());
      }} />}
      <IconButton icon="x" size="small" label="Close" onClick={props.onClose} />
    </div>
  );
}

/** P5 "Run again" on a finished task: a fresh copy with its checklist unticked and the same owners, opened at once. */
function RunAgain(props: { scope: PageScope; task: Task }) {
  const [busy, setBusy] = useState(false);
  if (!can('tasks.runAgain')) return null;
  return (
    <button type="button" class="task-again" disabled={busy} onClick={async () => {
      setBusy(true);
      try { const copy = await runAgain(props.task); if (copy) openDetail(props.scope, copy.id); } finally { setBusy(false); }
    }}><Icon name="arrow-clockwise" size={14} />Run again</button>
  );
}

/** A part's second line: done when, dropped, its wait, else its time. */
function partState(task: Task, now: number): string {
  const zone = dayZone.value;
  if (task.status === 'done') return task.completedAt ? doneText(task.completedAt, now, zone) : 'done';
  if (task.status === 'dropped') return 'dropped';
  return waitingLine(task, agentName, now, zone) ?? whenOf(task, now, zone)?.text ?? '';
}

function PartRow(props: { task: Task; scope: PageScope; now: number }) {
  const { task } = props;
  const finished = task.status === 'done' || task.status === 'dropped';
  const sub = partState(task, props.now);
  return (
    <li>
      <button type="button" class={`quest-row${finished ? ' done' : ''}${isMine(task) ? ' you' : ''}`} onClick={() => openDetail(props.scope, task.id)}>
        <span class="quest-ck" aria-hidden="true" />
        <span class="quest-who">{doerName(doerOf(task))}</span>
        <span class="quest-what"><span class="quest-title">{task.title}</span>{sub && <span class="quest-sub">{sub}</span>}<PlanSummary task={task} /></span>
      </button>
    </li>
  );
}

/** "AI this week 1 h 50 min" – nothing while it is read or when no agent turn ran on it this week. */
function AiWeek(props: { task: Task; parts: readonly Task[]; now: number }) {
  const zone = dayZone.value;
  const since = wallTime(weekOf(wallOf(props.now, zone).date)[0], 0, zone);
  const week = useWeekTime(props.task, props.parts, since);
  if (!week?.runs) return null;
  return <span class="quest-week">AI this week <b class="tabular">{week.partial ? 'at least ' : ''}{minutesText(week.ms / 60_000)}</b></span>;
}

export interface TaskViewProps {
  scope: PageScope;
  task: Task | View | null | undefined;
  /** The task it is a part of, when it is one. */
  parent?: Task;
  parts: readonly Task[];
  schedules: readonly Schedule[];
  now: number;
  onClose: () => void;
}

export function TaskView(props: TaskViewProps) {
  const { task, now, parts } = props;
  const own = task ? isMine(task) && task.kind !== 'quest' : false; // the person's own to-do: its own menu and tool
  const close = () => { if (task) void letGoOfTake(task).then((ok) => { if (ok) props.onClose(); }); else props.onClose(); };
  const build = (): MenuSection[] => (!task ? [] : own ? todoMenu(task, todoHandlers(task, props.scope), questChoices(taskIndex.peek())) : taskMenu(asView(task), props.scope));
  const menu = useContextMenu(build);
  if (!task) {
    return (
      <div class="task-detail">
        <DetailTop scope={props.scope} onClose={props.onClose} />
        <div class="detail-missing">{task === null ? <EmptyState>This task is gone.</EmptyState> : <Spinner />}</div>
      </div>
    );
  }
  const view = asView(task);
  const finished = task.status === 'done' || task.status === 'dropped';
  const who = own ? `Yours${task.createdBy !== HUMAN_ID ? ` · from ${agentName(task.createdBy)}` : ''}` : stateLine(view, agentName, now, dayZone.value);
  const loose = partsBesideChecklist(task.ledger, parts); // a part that is a handed-over checklist item counts in the checklist only
  const progress = questProgress(loose);
  const split = parts.length > 0 || task.kind === 'quest'; // a task with parts (a new one the person leads may have none yet)
  const order = (a: Task, b: Task) => Number(a.status === 'done' || a.status === 'dropped') - Number(b.status === 'done' || b.status === 'dropped') || a.sort - b.sort || a.createdAt - b.createdAt;
  const note = nextNote(props.schedules, new Set([task.id, ...parts.map((part) => part.id)]));
  const noteWhen = note?.nextAt !== undefined ? whenOf({ at: note.nextAt, minutes: 1 }, now, dayZone.value)?.text : undefined;
  return (
    <div class={`task-detail${split ? ' quest' : ''}${own ? ' own' : ''}`} style={split ? { '--qc': `var(--wf-c${questHue(task.id)})` } : undefined}>
      <DetailTop scope={props.scope} parent={props.parent} menu={build} onClose={close} />
      <div class="detail-body" {...menu}>
        <TitleEdit task={task} label={todoLabel(task)} />
        <div class="detail-meta">
          <TimeChip task={task} now={now} editable={task.assigneeKind === 'human' && !finished} />
          <span class="task-chip state">{who}</span>
          {task.priority > 0 && <span class="task-chip important"><Icon name="exclamation-mark" size={12} />Important</span>}
          {task.private && <span class="task-chip" title="You do this one; the AI keeps it in view"><Icon name="user" size={12} />Only me</span>}
          {task.widget?.type === 'timer' && repeatWords(task.widget.repeat) && <span class="task-chip">repeats {repeatWords(task.widget.repeat)}</span>}
        </div>
        <TaskAge task={task} now={now} />
        {task.doneWhen && <p class="quest-done-when"><b>Done when:</b> {task.doneWhen}</p>}
        {split && (loose.length > 0 || !readChecklist(task.ledger).length) && (
          <div class="quest-progress">
            <span class="quest-stats">
              <span class="quest-done-count"><b class="tabular">{progress.done}</b> of {progress.total} {progress.total === 1 ? 'part' : 'parts'} done</span>
              <AiWeek task={task} parts={parts} now={now} />
            </span>
            <span class="quest-bar" aria-hidden="true"><i style={{ width: `${progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%` }} /></span>
          </div>
        )}
        {task.notes.trim() && <Markdown text={task.notes} class="task-notes" />}
        <TaskPlan task={task} scope={props.scope} />
        {finished && <RunAgain scope={props.scope} task={task} />}
        <TodoWidget task={view} now={now} />
        {split && (
          <>
            <h4 class="detail-label">Parts</h4>
            <ul class="quest-rows">
              {[...parts].sort(order).map((part) => <PartRow key={part.id} task={part} scope={props.scope} now={now} />)}
              {!parts.length && <li class="tasks-empty">No parts yet.</li>}
            </ul>
          </>
        )}
        {note && <p class="ai-note"><Icon name="bell" size={13} /><b>{agentName(note.ownerId)} · next note{noteWhen ? ` ${noteWhen}` : ''}:</b> {note.payload.note ?? note.title}</p>}
      </div>
      <HistoryHead task={task} now={now} />
      <TaskThread taskId={task.id} />
    </div>
  );
}
