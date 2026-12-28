// What a task's chat adds to the chat's own details (chat/ChatDetails.tsx, opened by a tap on the title): the day and time
// of the person's to-do, "Only me", and who started it, when, and what it used so far (16.12.2026). 22.12.2026 (2.1.103,
// owner: "nicht diese komische Übersicht … alle möglichen Unterschritte, welcher Agent was macht, und niemand braucht das
// als Mensch"): the parts, their owners, the notes and the buttons went – the chat's lines hold them (TodoLine.tsx), the
// menu is ⋯ in its header; agents read the parts with tasks.list.
// Owns: these rows. Never: the chat's lines, the menu's items (task-menu.ts) or the task's data (lib/task-map.ts).

import { isFinished, type Task } from '../../shared/model/tasks.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { wallOf, wallTime } from '../../shared/text/when.ts';
import { spentText } from '../../shared/text/run-cost.ts';
import { dayZone } from '../lib/day-store.ts';
import { agentName, todoClock } from '../lib/store.ts';
import { Icon } from '../lib/ui.tsx';
import { hhmm, minuteOf } from './calendar-model.ts';
import { setTime } from './page-actions.ts';
import { WatchDetail } from './TaskWatches.tsx';
import { useTask } from './task-cache.ts';
import { momentText } from './when-text.ts';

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

export function TaskFacts(props: { roomId: string }) {
  const task = useTask(props.roomId);
  if (!task) return null;
  return (
    <section class="task-facts" aria-label="Task">
      {task.assigneeKind === 'human' && !isFinished(task.status) && <TimeField task={task} />}
      {task.private && <span class="task-chip" title="You do this one; the AI keeps it in view"><Icon name="user" size={12} />Only me</span>}
      <WatchDetail task={task} />
      <p class="detail-created">Started by {task.createdBy === HUMAN_ID ? 'you' : agentName(task.createdBy)} · {momentText(task.createdAt, todoClock.value, dayZone.value)}{task.spent ? ` · ${spentText(task.spent)}` : ''}</p>
    </section>
  );
}
