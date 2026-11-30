// "New task from this message" (rebuild tasks P6, 30.11.2026 – it took "Start thread"'s place in a message's menu): the
// message goes through the one task door like every other line (tasks.addLine with `from.message` – runtime/tasks/line.ts:
// one task, its words, files and chat as origin, its line quoted as the task's first log line) and lands where the door's
// own default sends a line (no receiver is picked here). The client id names the message, so a second click answers the
// task the first one made. One toast says which task and who got it ("Task → Mia"); Open shows the task.
// Owns: that action and its toast's words. Never: makes the task itself or decides who gets it.

import type { Message } from '../../shared/model/chat.ts';
import type { AddLineResult } from '../../shared/model/task-center.ts';
import { rpc } from '../lib/rpc.ts';
import { agentName } from '../lib/store.ts';
import { pushToast, toastError } from '../lib/toasts.ts';

/** Who a new task went to, as the toast names it: its owner when that is an agent, else the assistant woken to sort it, else "You". */
export function receiverName(result: Pick<AddLineResult, 'tasks' | 'assistantId'>, nameOf: (id: string) => string = agentName): string {
  const task = result.tasks[0];
  if (task?.assigneeKind === 'agent' && task.assigneeId) return nameOf(task.assigneeId);
  return result.assistantId ? nameOf(result.assistantId) : 'You';
}

/** The message as a new task (see the header). */
export async function newTaskFrom(message: Pick<Message, 'id'>): Promise<void> {
  try {
    const result = await rpc.call('tasks.addLine', { text: '', clientId: `msg-${message.id}`, from: { message: message.id } });
    const task = result.tasks[0];
    if (task) pushToast({ title: `✓ Task → ${receiverName(result)}`, body: task.title, taskId: task.id, tone: 'info' });
  } catch (error) {
    toastError(error, 'Task not added');
  }
}
