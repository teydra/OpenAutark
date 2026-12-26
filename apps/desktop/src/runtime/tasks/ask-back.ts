// An ask to a person that ends dropped without their word (an agent dropped it, not a quest's close) asks back: its
// maker and its quest's owner hear it – the one who dropped it reads the same in its tool answer.
// Owns: that rule and its line. Never: ends or reopens a task.

import { SYSTEM_ID } from '../../shared/ids.ts';
import { said, saidTitle } from '../../shared/text/plugin-label.ts';
import { isHumanActor } from '../../shared/model/people.ts';
import { isFinished, type Task, ownerOf } from '../../shared/model/tasks.ts';
import type { TaskServiceImpl } from './service.ts';
import { CLOSED } from './changes.ts';
import { tell } from './give.ts';
import { nameOf } from './names.ts';

/** An ask to a person that ended dropped without their word (by an agent, not a quest's close). */
export function droppedAsk(task: Task, by: string): boolean {
  if (task.status !== 'dropped' || task.kind === 'quest' || task.assigneeKind !== 'human') return false;
  if (isHumanActor(task.createdBy) || isHumanActor(by)) return false; // the person's own to-do, or their own word (a decline says why)
  if (by === SYSTEM_ID && task.result?.summary.startsWith(CLOSED)) return false; // its quest's owner closed the quest
  return task.result?.answer === undefined;
}

/** The question back to whoever needed the answer (see the header). */
export function askBackLine(s: Parameters<typeof nameOf>[0], task: Task, by: string): string {
  const person = nameOf(s, ownerOf(task));
  const dropper = by === task.createdBy ? '' : ` by ${nameOf(s, by)}`;
  const why = task.result?.summary?.trim();
  return `My ask to ${person} ${saidTitle(task.createdBy, task.title, 120)} was dropped${dropper} without their answer${why ? ` (${said(task.result?.plugin, why, 200)})` : ''}. `
    + 'A question to the person never just disappears: does the work still need it? Then ask again (tasks.save for the person) or set the wait anew; '
    + 'otherwise close what waited on it with a line why.';
}

/** After finish(): an ask dropped without the person's word asks its maker and its quest's owner back (not the one who dropped it). */
export function askDropped(t: TaskServiceImpl, task: Task, by: string): void {
  if (!droppedAsk(task, by)) return;
  const quest = task.parentId ? t.repo.get(task.parentId) : undefined;
  const questOwner = quest && !isFinished(quest.status) && quest.assigneeKind === 'agent' ? quest.assigneeId : undefined;
  const line = askBackLine(t.s, task, by);
  for (const who of new Set([task.createdBy, questOwner])) {
    if (!who || who === by || isHumanActor(who) || who === SYSTEM_ID) continue;
    const onQuest = who === questOwner && quest;
    tell(t.s, who, {
      reason: 'child', taskId: onQuest ? quest.id : task.id, key: `asked:${task.id}`,
      note: who === task.createdBy ? line : line.replace(/^My ask/, 'An ask in my quest'),
    });
  }
}
