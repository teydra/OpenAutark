// What stands under the line a person's own to-do has in its task's chat (22.12.2026, 2.1.103, owner: a task is only a chat –
// its small overview beside the chat is gone): its Done where no block in the line answers it, its time, and for a part of a
// bigger task ⋯ with that part's menu. The chat's own task has its ⋯ in the header (chat/ChatHeader.tsx). A finished one
// needs nothing here: the person's answer stands below it as their message. The same row stands under a part drawn without a
// line of its own (TodoTools, chat/TaskStart.tsx).
// Owns: that row. Never: the ask in the line (blocks/AskBlock.tsx), the tool (TodoWidget.tsx) or the menu's items (task-menu.ts).

import type { Message } from '../../shared/model/chat.ts';
import { isFinished, type TaskView } from '../../shared/model/tasks.ts';
import { isAskTask } from '../blocks/ask.ts';
import { openContextMenu } from '../lib/context-menu.tsx';
import { dayZone } from '../lib/day-store.ts';
import { roomOf, todoClock } from '../lib/store.ts';
import { taskViews } from '../lib/task-map.ts';
import { IconButton } from '../lib/ui.tsx';
import { isMine } from '../../shared/model/person-lists.ts';
import { menuOfTask } from './task-menu.ts';
import { TodoWidget } from './TodoWidget.tsx';
import { whenOf } from './when-text.ts';

export function TodoLine(props: { message: Message }) {
  const { message } = props;
  const task = message.taskId ? taskViews.value.get(message.taskId) : undefined;
  if (!task || task.messageId !== message.id || !isMine(task) || isFinished(task.status) || roomOf(task) !== message.conversationId) return null;
  return <TodoTools task={task} part={task.id !== message.conversationId} />;
}

/** The row itself. `part`: a part of the chat's task, with its own ⋯; `lineAway`: no line here draws its ask (TodoWidget). */
export function TodoTools(props: { task: TaskView; part: boolean; lineAway?: boolean }) {
  const { task } = props;
  const now = todoClock.value;
  const when = isFinished(task.status) ? undefined : whenOf(task, now, dayZone.value);
  return (
    <div class="todo-line" data-task-id={task.id}>
      {(props.lineAway || !task.widget || isAskTask(task)) && <TodoWidget task={task} now={now} lineAway={props.lineAway} />}
      {when && <span class={`todo-line-when${when.late ? ' late' : ''}`}>{when.text}</span>}
      {props.part && <IconButton icon="dots-three" size="small" label="More" aria-haspopup="menu" onClick={(event) => {
        const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
        openContextMenu(box.left, box.bottom, menuOfTask(task));
      }} />}
    </div>
  );
}
