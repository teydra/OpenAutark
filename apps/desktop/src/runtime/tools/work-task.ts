// 23.12.2026 (1.1.43): the task a command or a cloud job belongs to, and the drop that task already had when it started. An
// agent dropped its to-do and went on in the same turn: it split itself, and the parts worked on another to-do. Each later
// change of the dropped one – every start and end of a turn on it is one ("Working") – ended the parts' background commands,
// nine within two hours. What starts after a drop is work its agent goes on with, so only a later drop ends it. A drop by
// someone else is no way around: tools/task-taken.ts refuses new commands then.
// Owns: this one reading, for commands (builtin/command.ts, builtin/background.ts) and cloud jobs (cloud/tools.ts).
// Never: ends anything (tasks/ownership.ts does), or changes a pause: it ends all that runs on its task, whenever that started.

import { dropOf, isPaused } from '../../shared/model/tasks.ts';
import type { ToolContext } from './types.ts';

export function workTask(ctx: ToolContext): { taskId?: string; drop?: number } {
  const taskId = ctx.taskId ?? ctx.split?.parentTaskId;
  if (!taskId) return {};
  let drop: number | undefined;
  try { drop = dropOf(ctx.services.tasks?.get(taskId)); } catch (error) { ctx.services.log?.warn('the task of a command not read', { taskId, error: String(error) }); }
  return { taskId, ...(drop === undefined ? {} : { drop }) };
}

/** What starts takes a while – files are read, a command has its first wait – and nobody can end by its task what does not stand
 *  in a list yet: so it is asked right before it goes there. The reason why it ends instead, or undefined: it goes on. */
export function endedMeanwhile(ctx: ToolContext, work: ReturnType<typeof workTask>): 'dropped' | 'stopped' | undefined {
  if (!work.taskId) return undefined;
  try {
    const task = ctx.services.tasks?.get(work.taskId);
    if (task && isPaused(task)) return 'stopped';
    const drop = dropOf(task);
    return drop !== undefined && drop !== work.drop ? 'dropped' : undefined;
  } catch (error) { ctx.services.log?.warn('the task of a command not read', { taskId: work.taskId, error: String(error) }); return undefined; }
}
