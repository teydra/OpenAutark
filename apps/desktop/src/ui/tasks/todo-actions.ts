// What a to-do offers besides its widget, and which to-dos one tick finishes:
// "Can't do…" for an open to-do somebody else asked for; "Remove" for one the person added or a plugin made (nobody waits for it); "Done" for a mini-app to-do (its app may never report back); "Later" for every open
// to-do; "Send to team" for the person's own open to-do outside a bigger task; "Only me" for the person's own.
// Owns: that choice. Never: calls rpc or touches the DOM.

import { HUMAN_ID } from '../../shared/ids.ts';
import { appWidgetOf } from '../../shared/blocks/app-todo.ts';
import { isPluginAuthor } from '../../shared/model/external-contacts.ts';
import { isFinished, type Task } from '../../shared/model/tasks.ts';

export interface TodoActions {
  decline: boolean;
  remove: boolean;
  markDone: boolean;
  snooze: boolean;
  sendToTeam: boolean;
  onlyMe: boolean;
}

export function todoActions(task: Pick<Task, 'assigneeKind' | 'createdBy' | 'widget' | 'status'> & Partial<Pick<Task, 'parentId' | 'assigneeId'>>): TodoActions {
  const open = task.assigneeKind === 'human' && !isFinished(task.status);
  const mine = task.createdBy === HUMAN_ID;
  const nobodyWaits = mine || isPluginAuthor(task.createdBy); // the runtime's own test (runtime/tasks/decline.ts removeTodo)
  return {
    decline: open && !nobodyWaits,
    remove: task.assigneeKind === 'human' && nobodyWaits,
    markDone: open && Boolean(appWidgetOf(task.widget)),
    snooze: open,
    sendToTeam: open && mine && !task.parentId && !appWidgetOf(task.widget) && task.status !== 'waiting' && task.widget?.type !== 'timer',
    onlyMe: open && (!task.assigneeId || task.assigneeId === HUMAN_ID),
  };
}

export { checkAnswer, type CheckAnswer } from '../../shared/model/task-check.ts';
