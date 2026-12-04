// The ONE menu of a task (its chat's title and start message, its row in the quest column, a quest chip, the task
// bubble in a chat): Open in chat · Rename… (a dialog) · Give to… (me, "Team – Autark picks", the agents and – in the
// owner's session – the people; tasks.give) · Resume · Done · Reopen · Drop · Delete. Closing a task with parts (Done or
// Drop) ends its open parts with it – the confirmation says how many. Owner 19.11.2026: "zum Erstellen, zum Löschen";
// rebuild tasks P5: "task" and "parts" on screen. Text only.
// 04.12.2026 (a task opens as the normal chat): no "Open" – a click opens it; Rename… is a dialog like a chat's rename;
// deleting the task on screen goes back from its chat. The task's details (TaskFacts.tsx) use the same Give to… and Done.
// Owns: which items a task offers and what each one sends. Never: draws the menu (lib/context-menu.tsx) or settles an
// agent's to-do as verified (Done is the person's own work, or closing a quest).

import type { MenuSection } from '../lib/popover.tsx';
import type { Task, TaskView } from '../../shared/model/tasks.ts';
import { newId } from '../../shared/ids.ts';
import { askText, confirm } from '../lib/dialog.tsx';
import { route } from '../lib/router.ts';
import { rpc } from '../lib/rpc.ts';
import { agents } from '../lib/store.ts';
import { dropTask } from '../lib/task-map.ts';
import { toastError } from '../lib/toasts.ts';
import { recipientGroups } from './center-model.ts';
import { recipientPeople } from './RecipientMenu.tsx';
import { canOpenChat, closeTask, openTaskInChat } from './jump.ts';
import { applyTask, rename } from './page-actions.ts';
import { isFinished, ownerOf } from './work-model.ts';
import { canResume } from './waiting.ts';

async function run(call: () => Promise<TaskView | void>, failTitle: string): Promise<void> {
  try {
    const view = await call();
    if (view) applyTask(view);
  } catch (error) {
    toastError(error, failTitle);
  }
}

/** A quest's open to-dos (they end with it). */
function openTodos(task: TaskView): number {
  return task.kind === 'quest' ? (task.steps ?? []).filter((step) => !isFinished(step.status)).length : 0;
}

const endsToo = (task: TaskView) => { const open = openTodos(task); return open ? ` Its ${open === 1 ? 'open part ends' : `${open} open parts end`} with it.` : ''; };

async function finishTask(task: TaskView, status: 'done' | 'dropped'): Promise<void> {
  const ask = status === 'dropped' || openTodos(task) > 0;
  if (ask && !(await confirm({ title: status === 'done' ? 'Close this task as done?' : 'Drop this task?', body: `${task.title}.${endsToo(task)}`, confirmLabel: status === 'done' ? 'Done' : 'Drop task' }))) return;
  await run(() => rpc.call('tasks.finish', { id: task.id, ...(status === 'dropped' ? { status } : {}), clientId: newId('up') }), status === 'done' ? 'Could not complete' : 'Could not drop it');
}

/** The task – or one of its parts – is the one on screen. */
function onScreen(task: TaskView): boolean {
  const at = route.peek();
  return at.view === 'tasks' && !!at.task && (at.task === task.id || (task.steps ?? []).some((step) => step.id === at.task));
}

async function deleteTask(task: TaskView): Promise<void> {
  const body = task.kind === 'quest' ? 'The task and its parts are removed.' : 'The task is removed.'; // no chat holds it (rebuild tasks P2)
  if (!(await confirm({ title: 'Delete this task?', body, confirmLabel: 'Delete', danger: true }))) return;
  await run(async () => {
    await rpc.call('tasks.delete', { id: task.id });
    if (onScreen(task)) closeTask();
    dropTask(task.id);
  }, 'Could not delete');
}

/** "Rename…": the title in a dialog (guarded by the task's rev – a change meanwhile is never overwritten). */
export async function renameTask(task: Task): Promise<void> {
  const title = (await askText({ title: 'Rename task', label: 'Task name', value: task.title }))?.trim();
  if (title && title !== task.title) await rename(task, title);
}

const give = (task: TaskView, to: string) => run(() => rpc.call('tasks.give', { id: task.id, to }), 'Could not give it');

/**
 * "Give to…" for every unfinished task: me, "Team – Autark picks" one owner now, then the agents and – in the owner's
 * session – the active people; the current owner is left out. None for a finished task.
 */
export function giveTo(task: TaskView): MenuSection[] {
  if (isFinished(task.status)) return [];
  const owner = ownerOf(task);
  const mine = owner.kind === 'human';
  const groups = recipientGroups(agents.value, recipientPeople(true));
  const current = (id: string) => 'id' in owner && owner.id === id;
  const pick = (list: ReadonlyArray<{ label: string; hint?: string; target: { kind: string; id: string } }>) => list
    .filter((recipient) => recipient.target.kind === 'agent' || recipient.target.kind === 'person')
    .filter((recipient) => !current(recipient.target.id))
    .map((recipient) => ({ label: recipient.label, hint: recipient.hint, onSelect: () => void give(task, recipient.target.id) }));
  const sections: MenuSection[] = [
    { title: 'Give to…', items: [
      ...(mine ? [] : [{ label: 'Me', onSelect: () => void give(task, 'human') }]),
      { label: 'Team – Autark picks', onSelect: () => void give(task, 'team') },
      ...pick(groups.agents),
    ] },
    { title: 'People', items: pick(groups.people) },
  ];
  return sections.filter((section) => section.items.length > 0);
}

/** The menu's Done: a task with parts or the person's own task without a tool, while unfinished; else undefined. */
export function doneOf(task: TaskView): (() => void) | undefined {
  const mine = ownerOf(task).kind === 'human';
  return !isFinished(task.status) && (task.kind === 'quest' || (mine && !task.widget)) ? () => void finishTask(task, 'done') : undefined;
}

export function taskMenu(task: TaskView): MenuSection[] {
  const finished = isFinished(task.status);
  const done = doneOf(task);
  const reopen = () => void run(() => rpc.call('tasks.update', { id: task.id, patch: { status: 'open' } }), 'Could not reopen');
  return [
    { items: [
      ...(canOpenChat(task.conversationId) ? [{ label: 'Open in chat', onSelect: () => openTaskInChat(task) }] : []),
      { label: 'Rename…', onSelect: () => void renameTask(task) },
    ] },
    ...giveTo(task),
    { items: [
      ...(canResume(task) ? [{ label: 'Resume', onSelect: () => void run(() => rpc.call('tasks.update', { id: task.id, patch: { status: 'open' } }), 'Could not resume') }] : []),
      ...(done ? [{ label: 'Done', onSelect: done }] : []),
      ...(finished ? [{ label: 'Reopen', onSelect: reopen }] : [{ label: 'Drop', onSelect: () => void finishTask(task, 'dropped') }]),
      { label: 'Delete', danger: true, onSelect: () => void deleteTask(task) },
    ] },
  ];
}
