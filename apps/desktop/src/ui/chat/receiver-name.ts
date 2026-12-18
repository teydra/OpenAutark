// Who a new task went to, as the toast of "/todo" and "/task" names it (composer/slash.ts): its owner when that is an
// agent, "Team" while Autark places it (as the task menu's "Team – Autark picks"; the CEO 08.12.2026 on tasks: "kein
// Auto"), else "You".
// Owns: those words. Never: makes a task or decides who gets it.

import type { AddLineResult } from '../../shared/model/task-center.ts';
import { agentName } from '../lib/store.ts';

export function receiverName(result: Pick<AddLineResult, 'tasks'>, nameOf: (id: string) => string = agentName): string {
  const task = result.tasks[0];
  if (task?.assigneeKind === 'agent' && task.assigneeId) return nameOf(task.assigneeId);
  return task?.assigneeKind === 'team' ? 'Team' : 'You';
}
