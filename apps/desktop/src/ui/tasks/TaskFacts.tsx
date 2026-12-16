// A task's facts, first in its chat's details panel (chat/ChatDetails.tsx): Done and ⋯ (the task's menu), its time, the
// notes and the person's own tool where the chat does not show them already, and its parts – a click folds one open, and so
// is the part the route names (#/tasks/<part>); its last line says who started it, when, and what it used so far (16.12.2026).
// Owns: the facts' markup and which part is folded open. Never: the chat's lines, the tool's body (TodoWidget.tsx), the
// menu's items (task-menu.ts) or the task's data (lib/task-map.ts).

import { useEffect, useState } from 'preact/hooks';
import type { Task } from '../../shared/model/tasks.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { wallOf, wallTime } from '../../shared/text/when.ts';
import { spentText } from '../../shared/text/run-cost.ts';
import { Markdown } from '../blocks/markdown.tsx';
import { startOf } from '../chat/task-start.ts';
import { openContextMenu } from '../lib/context-menu.tsx';
import { dayZone } from '../lib/day-store.ts';
import { route } from '../lib/router.ts';
import { agentName, todoClock } from '../lib/store.ts';
import { taskViews } from '../lib/task-map.ts';
import { Icon, IconButton } from '../lib/ui.tsx';
import { hhmm, minuteOf } from './calendar-model.ts';
import { setTime } from './page-actions.ts';
import { isMine } from './page-model.ts';
import { useTask } from './task-cache.ts';
import { doneOf, menuOfTask } from './task-menu.ts';
import { TodoWidget } from './TodoWidget.tsx';
import { waitingLine } from './waiting.ts';
import { doneText, momentText, whenOf } from './when-text.ts';
import { asView, isFinished } from './work-model.ts';

/** Done · ⋯ – what the person can do with the task. */
function Actions(props: { task: Task }) {
  const done = doneOf(asView(props.task));
  return (
    <div class="facts-actions">
      {done && <button type="button" class="facts-act" onClick={done}><Icon name="check" size={14} />Done</button>}
      <IconButton icon="dots-three" size="small" label="More" aria-haspopup="menu" onClick={(event) => {
        const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
        openContextMenu(box.left, box.bottom, menuOfTask(props.task));
      }} />
    </div>
  );
}

/** The person's own open to-do: its day and time, changed or cleared here. */
function TimeField(props: { task: Task }) {
  const zone = dayZone.value;
  const at = props.task.at !== undefined ? wallOf(props.task.at, zone) : undefined;
  return (
    <input type="datetime-local" class="facts-time" aria-label="Time" value={at ? `${at.date}T${hhmm(at.minutes)}` : ''}
      onChange={(event) => {
        const [date, time] = event.currentTarget.value.split('T');
        const minute = time ? minuteOf(time.slice(0, 5)) : undefined;
        void setTime(props.task, date && minute !== undefined ? wallTime(date, minute, zone) : null);
      }} />
  );
}

/** A part's second line: done when, dropped, its wait, else its time. */
function partState(task: Task, now: number): string {
  const zone = dayZone.value;
  if (task.status === 'done') return task.completedAt ? doneText(task.completedAt, now, zone) : 'done';
  if (task.status === 'dropped') return 'dropped';
  return waitingLine(task, agentName, now, zone) ?? whenOf(task, now, zone)?.text ?? '';
}

function Body(props: { task: Task; roomId: string; now: number }) {
  const { task, now } = props;
  const shownInChat = startOf(task, props.roomId); // the chat's first line already holds the notes and the tool
  return (
    <>
      {!shownInChat && task.notes.trim() && <Markdown text={task.notes} class="task-notes" />}
      {!shownInChat && isMine(task) && task.kind !== 'quest' && <TodoWidget task={asView(task)} now={now} />}
    </>
  );
}

/** Unfinished parts first, then their order, then when they were made. */
const order = (a: Task, b: Task) => Number(isFinished(a.status)) - Number(isFinished(b.status)) || a.sort - b.sort || a.createdAt - b.createdAt;

export function TaskFacts(props: { roomId: string }) {
  const { roomId } = props;
  const task = useTask(roomId);
  const at = route.value.view === 'tasks' ? route.value.task : undefined;
  const routed = at && at !== roomId ? at : undefined; // the part the route names is folded open
  const [openPart, setOpenPart] = useState<string | undefined>(routed);
  useEffect(() => { if (routed) setOpenPart(routed); }, [routed]);
  if (!task) return null;
  const now = todoClock.value;
  const parts = [...taskViews.value.values()].filter((item) => item.parentId === roomId).sort(order);
  return (
    <section class="task-facts" aria-label="Task">
      <Actions task={task} />
      {task.assigneeKind === 'human' && !isFinished(task.status) && <TimeField task={task} />}
      {task.private && <span class="task-chip" title="You do this one; the AI keeps it in view"><Icon name="user" size={12} />Only me</span>}
      <Body task={task} roomId={roomId} now={now} />
      {parts.length > 0 && (
        <ul class="quest-rows" aria-label="Parts">
          {parts.map((part) => {
            const open = openPart === part.id;
            return (
              <li key={part.id} class={open ? 'facts-part open' : 'facts-part'}>
                <button type="button" class={`quest-row${isFinished(part.status) ? ' done' : ''}${part.status === 'dropped' ? ' dropped' : ''}${isMine(part) ? ' you' : ''}`}
                  aria-expanded={open} onClick={() => setOpenPart(open ? undefined : part.id)}>
                  <span class="quest-ck" aria-hidden="true" />
                  <span class="quest-who">{part.assigneeKind === 'human' ? 'You' : part.assigneeId ? agentName(part.assigneeId) : ''}</span>
                  <span class="quest-what"><span class="quest-title">{part.title}</span><span class="quest-sub">{partState(part, now)}</span></span>
                </button>
                {open && <div class="facts-part-body"><Body task={part} roomId={roomId} now={now} /><Actions task={part} /></div>}
              </li>
            );
          })}
        </ul>
      )}
      <p class="detail-created">Started by {task.createdBy === HUMAN_ID ? 'you' : agentName(task.createdBy)} · {momentText(task.createdAt, now, dayZone.value)}{task.spent ? ` · ${spentText(task.spent)}` : ''}</p>
    </section>
  );
}
