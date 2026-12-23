// 23.12.2026 (1.1.43): the task a command or a cloud job belongs to, and the drop that task already had when it started. An
// agent dropped its to-do and went on in the same turn: it split itself, and the parts worked on another to-do. Each later
// change of the dropped one – every start and end of a turn on it is one ("Working") – ended the parts' background commands,
// nine within two hours. What starts after a drop is work its agent goes on with, so only a later drop ends it. A drop by
// someone else is no way around: tools/task-taken.ts refuses new commands then.
// What starts takes a while – files are read, a command has its first wait – and stands in no list until then, so an end of its
// task cannot reach it there, and a look at the task afterwards is not enough: by then it may be resumed or open again. So each
// end leaves its trace here (workEnded), and what starts compares it right before it is spawned and before it goes into its
// list (startsWork).
// Owns: this one reading and the trace, for commands (builtin/command.ts, builtin/background.ts) and cloud jobs (cloud/tools.ts).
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

/** What has ended the work of a task since this runtime started: how often a pause or a Stop did, and its last drop. */
const ends = new Map<string, { stops: number; drop?: number }>();

/** An end of the work of this task: `drop` for a drop, none for a pause or a Stop. tasks/ownership.ts calls it at every end. */
export function workEnded(taskId: string, drop?: number): void {
  const was = ends.get(taskId) ?? { stops: 0 };
  ends.set(taskId, drop === undefined ? { ...was, stops: was.stops + 1 } : { ...was, drop });
}

type End = 'dropped' | 'stopped' | undefined;

/** Called before the first wait of what starts. `cut`, asked right before a command is spawned: whether its task was dropped or
 *  stopped since, also when that is undone by now. `over`, asked right before it goes into its list: the same, or a pause its
 *  task stands under, which lets nothing run on. Undefined: it goes on. */
export function startsWork(ctx: ToolContext): { work: ReturnType<typeof workTask>; cut: () => End; over: () => End } {
  const work = workTask(ctx);
  const was = work.taskId ? ends.get(work.taskId) : undefined;
  const cut = (): End => {
    const now = work.taskId ? ends.get(work.taskId) : undefined;
    if ((now?.stops ?? 0) !== (was?.stops ?? 0)) return 'stopped';
    return now?.drop !== was?.drop && now?.drop !== work.drop ? 'dropped' : undefined;
  };
  return {
    work,
    cut,
    over: () => {
      const meanwhile = cut();
      if (meanwhile || !work.taskId) return meanwhile;
      try {
        const task = ctx.services.tasks?.get(work.taskId);
        if (task && isPaused(task)) return 'stopped';
        const drop = dropOf(task);
        return drop !== undefined && drop !== work.drop ? 'dropped' : undefined;
      } catch (error) { ctx.services.log?.warn('the task of a command not read', { taskId: work.taskId, error: String(error) }); return undefined; }
    },
  };
}
