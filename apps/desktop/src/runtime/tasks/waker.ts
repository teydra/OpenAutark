// What will bring an agent back to one of its tasks without anyone doing anything: the task's own time or watch, a wait set for
// it, an open to-do under it, a command or a cloud job that runs for it, a part that stays with it. The done check after a turn
// (ownership.ts) and the end of a turn in Full Autark (agents/go-on.ts) ask it, so both mean the same.
// Owns: that answer. Never: the wakes in the queue and the turns that run (each asker takes them its own way), or a wake.

import { isFinished, type Task } from '../../shared/model/tasks.ts';
import type { RuntimeServices } from '../contracts.ts';
import { stayIn } from '../splits/stays.ts';
import { backgroundRunning } from '../tools/builtin/background.ts';
import { waitsOf } from '../waits/record.ts';
import { TaskRepo } from './repo.ts';
import { roomOf } from './thread.ts';

export function hasWaker(s: Pick<RuntimeServices, 'db' | 'cloud'>, task: Task, now: number): boolean {
  const agentId = task.assigneeId!;
  if (task.ledger.watch !== undefined || (task.at !== undefined && task.at > now)) return true;
  if (waitsOf(s.db, agentId).some((wait) => wait.taskId === task.id)) return true;
  if (new TaskRepo(s.db).children(task.id).some((step) => !isFinished(step.status))) return true;
  if (backgroundRunning(agentId, task.id) || s.cloud?.jobs.openFor(agentId, task.id) === true) return true;
  // It rests until a line comes, and a reminder would bring the main turn into its place.
  const stays = stayIn(s.db, agentId, roomOf(task))?.taskId;
  return stays !== undefined && (stays === task.id || stays === roomOf(task));
}
