// Who a new task went to, as the toast of "/todo" and "/task" names it (composer/slash.ts): its owner when that is an
// agent, "Auto" while Autark places it, else "You".
// Owns: those words. Never: makes a task or decides who gets it.

import type { AddLineResult } from '../../shared/model/task-center.ts';
import { agentName } from '../lib/store.ts';

export function receiverName(result: Pick<AddLineResult, 'tasks'>, nameOf: (id: string) => string = agentName): string {
  const task = result.tasks[0];
  if (task?.assigneeKind === 'agent' && task.assigneeId) return nameOf(task.assigneeId);
  return task?.assigneeKind === 'team' ? 'Auto' : 'You';
}
