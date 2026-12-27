// Whoever gave a task hears when it stands still before its end (19.12.2026, CEO: handed-over work comes back on its own –
// nobody finds "I am not finished" later): paused (a person's Stop, the brake, the spend limit), stuck, removed, or left
// without an owner. How it ended is tasks/lifecycle.ts tellGiver.
// - an agent by a wake under one key per task (`stopped:<id>`), in its own open parent task, else nowhere in particular –
//   never on the paused task itself, whose wakes wait for the person (agents/turn-prepare.ts); an owner whose own parent
//   task is paused too hears nothing, that work stands still with it;
// - a person by a notification, only when Autark stopped it: their own Stop is no news to them;
// - going on before anyone read it takes the word back (goesOn).
// Owns: the givers' order and that word. Never: tells the one who did it or the task's owner, or resumes a task.

import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { saidTitle } from '../../shared/text/plugin-label.ts';
import { giverOf, isFinished, isPaused, ownerOf, type Task } from '../../shared/model/tasks.ts';
import { isHumanActor, isPersonId } from '../../shared/model/people.ts';
import type { TaskServiceImpl } from './service.ts';
import { tell } from './give.ts';
import { nameOf, noticeTitle } from './names.ts';

/** Who handed `task` on, nearest first, each once: its giver (giverOf), then its chain (ledger.givers) back to the first. */
export function giversNearestFirst(task: Task): string[] {
  const chain = [giverOf(task), ...[...(task.ledger.givers ?? [])].reverse()];
  return chain.filter((id, index) => id && chain.indexOf(id) === index);
}

const keyOf = (task: Task): string => `stopped:${task.id}`;

/** `how` ends the sentence '"<title>" (<id>), which I gave <name>, …' – what happened and what makes it go on. */
export function stoodStill(t: TaskServiceImpl, task: Task, by: string, how: string): void {
  if (isFinished(task.status)) return;
  const owner = ownerOf(task);
  const chain = giversNearestFirst(task);
  chain.forEach((giver, index) => {
    if (giver === by || giver === owner || giver === SYSTEM_ID) return;
    if (isHumanActor(giver)) {
      if (by === SYSTEM_ID) tell(t.s, isPersonId(giver) ? giver : HUMAN_ID, { kind: 'blocker', title: noticeTitle(task), body: excerpt(`It ${how}`, 160), taskId: task.id }, task);
      return;
    }
    const parent = task.parentId ? t.repo.get(task.parentId) : undefined;
    const own = parent && parent.assigneeKind === 'agent' && parent.assigneeId === giver && !isFinished(parent.status) ? parent : undefined;
    if (own && isPaused(own)) return;
    const handedTo = index === 0 ? owner : chain[index - 1];
    tell(t.s, giver, { reason: 'child', ...(own ? { taskId: own.id } : {}), key: keyOf(task), note: `${saidTitle(task.createdBy, task.title, 120)} (${task.id}), which I gave ${nameOf(t.s, handedTo)}, ${how}` });
  });
}

/** The task goes on: a word about its stop nobody read yet is taken back. */
export function goesOn(t: TaskServiceImpl, task: Task): void {
  for (const giver of giversNearestFirst(task)) if (!isHumanActor(giver) && giver !== SYSTEM_ID) t.s.wakes.cancelKey?.(giver, keyOf(task));
}
