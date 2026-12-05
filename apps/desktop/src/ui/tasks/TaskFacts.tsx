// A task's facts, first in its room's details panel (chat/ChatDetails.tsx) – 04.12.2026, owner: a task opens as the
// normal chat, so what the old task view's head and Details held moved here (that view and its log view are deleted).
// One row – Done (a task with parts, or the person's own task without a tool), Give to…, ⋯ (the task's menu) –;
// its chips (time – the person's own editable –, Important, Only me, repeats); since when it was made or stuck; Done
// when; parts done of all with the AI's time this week; the notes; its checklist (TaskPlan.tsx); Run again on a finished
// one; the person's own tool when the task's line in the room is its start (an ask: "Can't do…" writes its reason here);
// its parts – a click folds one open: its age, notes, Done when, checklist, the person's own tool, its menu and a part's own lines
// from before one log ("Earlier lines", read only) –; the next note its agents left themselves; who started it. The part
// the route names (#/tasks/<part>) is folded open.
// Owns: the facts' markup and which part is folded open. Never: the room's lines (MessageList), the tool's body
// (TodoWidget.tsx), the menus' items (task-menu.ts, todo-menu.ts) or the task's data (lib/task-map.ts).

import { useEffect, useState } from 'preact/hooks';
import type { Task } from '../../shared/model/tasks.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { wallOf, wallTime } from '../../shared/text/when.ts';
import { Markdown } from '../blocks/markdown.tsx';
import { repeatWords } from '../chat/composer/schedule-rule.ts';
import { MessageList } from '../chat/MessageList.tsx';
import { startOf } from '../chat/task-start.ts';
import { openContextMenu } from '../lib/context-menu.tsx';
import { dayZone } from '../lib/day-store.ts';
import type { MenuSection } from '../lib/popover.tsx';
import { can } from '../lib/session.ts';
import { agentName, ensureConversation, loadMessages, todoClock } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { Icon, IconButton } from '../lib/ui.tsx';
import { lineRoomOf } from './ask-strip-model.ts';
import { weekOf } from './calendar-model.ts';
import { openTask } from './jump.ts';
import { runAgain } from './page-actions.ts';
import { taskIndex } from './page-data.ts';
import { doerOf, isMine, nextNote, questHue, questProgress } from './page-model.ts';
import { routePart } from './page-state.ts';
import { useWeekTime } from './quest-runs.ts';
import { ensureSchedules, schedules } from './schedules.ts';
import { useTask } from './task-cache.ts';
import { doneOf, giveTo } from './task-menu.ts';
import { TimeChip } from './TaskEdit.tsx';
import { PlanSummary, TaskPlan } from './TaskPlan.tsx';
import { menuOfTask, TodoWidget } from './TodoWidget.tsx';
import { ageOf, waitCheckNote, waitingLine } from './waiting.ts';
import { doneText, minutesText, momentText, whenOf } from './when-text.ts';
import { asView, isFinished } from './work-model.ts';
import { doerName } from './WorkRow.tsx';

/** A menu under the button that opened it. */
function menuAt(event: MouseEvent, sections: MenuSection[]): void {
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
  openContextMenu(box.left, box.bottom, sections);
}

/** Done · Give to… · ⋯ – the task's menu as buttons, each only where it does something. */
function FactsActions(props: { task: Task }) {
  const view = asView(props.task);
  const done = doneOf(view);
  const give = giveTo(view);
  return (
    <div class="facts-actions">
      {done && <button type="button" class="facts-act" onClick={done}><Icon name="check" size={14} />Done</button>}
      {give.length > 0 && <button type="button" class="facts-act" aria-haspopup="menu" onClick={(event) => menuAt(event, give)}>Give to…</button>}
      <IconButton icon="dots-three" size="small" label="More" aria-haspopup="menu" onClick={(event) => menuAt(event, menuOfTask(props.task))} />
    </div>
  );
}

/** "Created on Thu 26 Nov 21:20 · Stuck since …" for unfinished work (Mika's S9 review 27.11.2026). */
function TaskAge(props: { task: Task; now: number }) {
  if (isFinished(props.task.status)) return null;
  const age = ageOf(props.task, props.now, dayZone.value);
  return <p class="detail-age">{age.created}{age.stuck && <> · <span class="late">{age.stuck}</span></>}</p>;
}

/** "AI this week 1 h 50 min" – nothing while it is read or when no agent turn ran on it this week. */
function AiWeek(props: { task: Task; parts: readonly Task[]; now: number }) {
  const zone = dayZone.value;
  const since = wallTime(weekOf(wallOf(props.now, zone).date)[0], 0, zone);
  const week = useWeekTime(props.task, props.parts, since);
  if (!week?.runs) return null;
  return <span class="quest-week">AI this week <b class="tabular">{week.partial ? 'at least ' : ''}{minutesText(week.ms / 60_000)}</b></span>;
}

/** "Run again" on a finished task: a fresh copy with its checklist unticked and the same owners, opened at once. */
function RunAgain(props: { task: Task }) {
  const [busy, setBusy] = useState(false);
  if (!can('tasks.runAgain')) return null;
  return (
    <button type="button" class="task-again" disabled={busy} onClick={async () => {
      setBusy(true);
      try { const copy = await runAgain(props.task); if (copy) openTask(copy.id); } finally { setBusy(false); }
    }}><Icon name="arrow-clockwise" size={14} />Run again</button>
  );
}

/** A part's own thread from before one log, folded: a click shows its lines (read only). Nothing when it has none. */
function EarlierLines(props: { partId: string }) {
  const { partId } = props;
  const [found, setFound] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    setFound(false);
    setOpen(false);
    let alive = true;
    ensureConversation(partId).then((chat) => { if (alive) setFound(Boolean(chat)); }, () => undefined);
    return () => { alive = false; };
  }, [partId]);
  useEffect(() => { if (open) loadMessages(partId).catch((error) => toastError(error, 'The earlier lines could not be loaded')); }, [partId, open]);
  if (!found) return null;
  return (
    <div class="facts-earlier">
      <button type="button" class="status-line toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name={open ? 'caret-down' : 'caret-right'} size={11} /><span>Earlier lines</span>
      </button>
      {open && <MessageList conversationId={partId} loading={false} />}
    </div>
  );
}

/** bridge 0.3.31: the small note on a wait the one-time pass could not tie to one person, task or date (ui/tasks/waiting.ts). */
function WaitCheckNote(props: { task: Task; now: number }) {
  const note = waitCheckNote(props.task, props.now, dayZone.value);
  return note ? <p class="quest-done-when wait-check" role="note"><Icon name="exclamation-mark" size={12} /> {note}</p> : null;
}

/** A part's second line: done when, dropped, its wait, else its time. */
function partState(task: Task, now: number): string {
  const zone = dayZone.value;
  if (task.status === 'done') return task.completedAt ? doneText(task.completedAt, now, zone) : 'done';
  if (task.status === 'dropped') return 'dropped';
  return waitingLine(task, agentName, now, zone) ?? whenOf(task, now, zone)?.text ?? '';
}

/** The person's own tool, unless the task's line in the room draws it (an ask asked there answers in place). */
const toolHere = (task: Task, roomId: string): boolean => isMine(task) && task.kind !== 'quest' && !startOf(task, roomId);

/** One part: its row, and folded open what its own view held. */
function PartRow(props: { task: Task; roomId: string; open: boolean; onToggle: () => void; now: number }) {
  const { task, now } = props;
  const finished = isFinished(task.status);
  const sub = partState(task, now);
  const ownLine = Boolean(task.messageId) && lineRoomOf(task) === props.roomId; // its ask's line in the room draws its block
  return (
    <li class={props.open ? 'facts-part open' : 'facts-part'}>
      <button type="button" class={`quest-row${finished ? ' done' : ''}${isMine(task) ? ' you' : ''}`} aria-expanded={props.open} onClick={props.onToggle}>
        <span class="quest-ck" aria-hidden="true" />
        <span class="quest-who">{doerName(doerOf(task))}</span>
        <span class="quest-what"><span class="quest-title">{task.title}</span>{sub && <span class="quest-sub">{sub}</span>}<PlanSummary task={task} /></span>
      </button>
      {props.open && (
        <div class="facts-part-body">
          <TaskAge task={task} now={now} />
          <WaitCheckNote task={task} now={now} />
          {task.notes.trim() && <Markdown text={task.notes} class="task-notes" />}
          {task.doneWhen && <p class="quest-done-when"><b>Done when:</b> {task.doneWhen}</p>}
          <TaskPlan task={task} />
          {isMine(task) && !ownLine && <TodoWidget task={asView(task)} now={now} />}
          <FactsActions task={task} />
          <EarlierLines partId={task.id} />
        </div>
      )}
    </li>
  );
}

/** Unfinished parts first, then their order, then when they were made. */
const order = (a: Task, b: Task) => Number(isFinished(a.status)) - Number(isFinished(b.status)) || a.sort - b.sort || a.createdAt - b.createdAt;

export function TaskFacts(props: { roomId: string }) {
  const { roomId } = props;
  const task = useTask(roomId);
  const at = routePart().task;
  const routed = at && at !== roomId ? at : undefined; // the part the route names
  const [openPart, setOpenPart] = useState<string | undefined>(routed);
  useEffect(() => { if (routed) setOpenPart(routed); }, [routed]);
  useEffect(() => { ensureSchedules(); }, []);
  if (!task) return null;
  const now = todoClock.value;
  const zone = dayZone.value;
  const parts = [...taskIndex.value.values()].filter((item) => item.parentId === roomId).sort(order);
  const finished = isFinished(task.status);
  const split = parts.length > 0 || task.kind === 'quest'; // a task with parts (a new one the person leads may have none yet)
  const progress = questProgress(parts);
  const repeats = task.widget?.type === 'timer' ? repeatWords(task.widget.repeat) : undefined;
  const note = nextNote(schedules.value, new Set([task.id, ...parts.map((part) => part.id)]));
  const noteWhen = note?.nextAt !== undefined ? whenOf({ at: note.nextAt, minutes: 1 }, now, zone)?.text : undefined;
  return (
    <section class="task-facts" aria-label="Task" style={split ? { '--qc': `var(--wf-c${questHue(task.id)})` } : undefined}>
      <FactsActions task={task} />
      <div class="facts-chips">
        <TimeChip task={task} now={now} editable={task.assigneeKind === 'human' && !finished} />
        {task.priority > 0 && <span class="task-chip important"><Icon name="exclamation-mark" size={12} />Important</span>}
        {task.private && <span class="task-chip" title="You do this one; the AI keeps it in view"><Icon name="user" size={12} />Only me</span>}
        {repeats && <span class="task-chip">repeats {repeats}</span>}
      </div>
      <TaskAge task={task} now={now} />
      <WaitCheckNote task={task} now={now} />
      {task.doneWhen && <p class="quest-done-when"><b>Done when:</b> {task.doneWhen}</p>}
      {split && (
        <div class="quest-progress">
          <span class="quest-stats">
            <span class="quest-done-count"><b class="tabular">{progress.done}</b> of {progress.total} {progress.total === 1 ? 'part' : 'parts'} done</span>
            <AiWeek task={task} parts={parts} now={now} />
          </span>
          <span class="quest-bar" aria-hidden="true"><i style={{ width: `${progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%` }} /></span>
        </div>
      )}
      <TaskPlan task={task} />
      {finished && <RunAgain task={task} />}
      {toolHere(task, roomId) && <TodoWidget task={asView(task)} now={now} />}
      {split && (
        <>
          <h4 class="detail-label">Parts</h4>
          <ul class="quest-rows">
            {parts.map((part) => (
              <PartRow key={part.id} task={part} roomId={roomId} open={openPart === part.id} now={now}
                onToggle={() => setOpenPart(openPart === part.id ? undefined : part.id)} />
            ))}
            {!parts.length && <li class="tasks-empty">No parts yet.</li>}
          </ul>
        </>
      )}
      {note && <p class="ai-note"><Icon name="bell" size={13} /><b>{agentName(note.ownerId)} · next note{noteWhen ? ` ${noteWhen}` : ''}:</b> {note.payload.note ?? note.title}</p>}
      <p class="detail-created">Started by {task.createdBy === HUMAN_ID ? 'you' : agentName(task.createdBy)} · {momentText(task.createdAt, now, zone)}</p>
    </section>
  );
}
