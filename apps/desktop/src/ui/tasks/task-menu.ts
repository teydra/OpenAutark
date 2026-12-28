// The ONE right-click menu of a task (its row, its chat's title and start message, a chip): for the person's own to-do
// Later ›, Can't do… (asks why in a dialog, 22.12.2026), Send to team, Only me, Stop repeating; for every task the chat it came from, Rename…, Give to… (me,
// "Team – Autark picks", agents and people), Undo file changes (files/undo.ts), Pause or Resume, Done, Reopen, Drop and Remove/Delete. Closing a task with parts ends
// its open parts with it – the confirmation says how many.
// Owns: which items a task offers and what each sends. Never: draws the menu (lib/context-menu.tsx).

import type { MenuItem, MenuSection } from '../lib/popover.tsx';
import { isFinished, isPaused, type Task, type TaskView } from '../../shared/model/tasks.ts';
import { newId } from '../../shared/ids.ts';
import { daySettingsOf } from '../../shared/model/day-settings.ts';
import { askText, confirm } from '../lib/dialog.tsx';
import { route } from '../lib/router.ts';
import { rpc } from '../lib/rpc.ts';
import { people } from '../lib/people.ts';
import { can, isOwner } from '../lib/session.ts';
import { agents, settings } from '../lib/store.ts';
import { dayZone } from '../lib/day-store.ts';
import { dropTask } from '../lib/task-map.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { recipientGroups } from './center-model.ts';
import { handBackQuietly } from './BrowserTodo.tsx';
import { canOpenChat, closeTask, openTaskInChat } from './jump.ts';
import { act, attempt, decline, later, removeOwn, rename, sendToTeam, setOnlyMe, stopRepeating } from './page-actions.ts';
import { isMine } from '../../shared/model/person-lists.ts';
import { todoActions } from './todo-actions.ts';
import { letGoOfTake, markDoneByHand } from './TodoWidget.tsx';
import { snoozeChoices } from './todo-time.ts';
import { canPause } from './waiting.ts';
import { asView, ownerOf } from './work-model.ts';

const openParts = (task: TaskView): number => (task.steps ?? []).filter((step) => !isFinished(step.status)).length;

async function finishTask(task: TaskView, status: 'done' | 'dropped'): Promise<void> {
  const parts = openParts(task);
  const ends = parts ? ` Its ${parts === 1 ? 'open part ends' : `${parts} open parts end`} with it.` : '';
  if ((status === 'dropped' || parts) && !(await confirm({ title: status === 'done' ? 'Close this task as done?' : 'Drop this task?', body: `${task.title}.${ends}`, confirmLabel: status === 'done' ? 'Done' : 'Drop task' }))) return;
  await act(() => rpc.call('tasks.finish', { id: task.id, ...(status === 'dropped' ? { status } : {}), clientId: newId('up') }), status === 'done' ? 'Could not complete' : 'Could not drop it');
}

async function deleteTask(task: TaskView): Promise<void> {
  if (!(await confirm({ title: 'Delete this task?', body: openParts(task) ? 'The task and its parts are removed.' : 'The task is removed.', confirmLabel: 'Delete', danger: true }))) return;
  await attempt(async () => {
    await rpc.call('tasks.delete', { id: task.id });
    const at = route.peek();
    if (at.view === 'tasks' && at.task === task.id) closeTask();
    dropTask(task.id);
  }, 'Could not delete');
}

/** "Rename…": the title, guarded by the task's rev. */
export async function renameTask(task: Task): Promise<void> {
  const title = (await askText({ title: 'Rename task', label: 'Task name', value: task.title }))?.trim();
  if (title && title !== task.title) await rename(task, title);
}

/** "Can't do…": why, or nothing – the asker hears it; a take not sent yet asks first. */
async function cantDo(task: TaskView): Promise<void> {
  const reason = await askText({ title: "Can't do this?", label: 'Why not? (optional)', confirmLabel: 'Send', optional: true });
  if (reason === null || !(await letGoOfTake(task))) return;
  if (await decline(task, reason)) handBackQuietly(task.id);
}

const give = (task: TaskView, to: string) => act(() => rpc.call('tasks.give', { id: task.id, to }), 'Could not give it');

/** "Give to…" for every unfinished task: the current owner is left out. */
function giveTo(task: TaskView): MenuSection[] {
  if (isFinished(task.status)) return [];
  const owner = ownerOf(task);
  const groups = recipientGroups(agents.value, isOwner() ? people.value : []); // F-52: people only in the owner's own session
  const pick = (list: ReadonlyArray<{ label: string; hint?: string; target: { id: string } }>) => list
    .filter((recipient) => !('id' in owner && owner.id === recipient.target.id))
    .map((recipient) => ({ label: recipient.label, hint: recipient.hint, onSelect: () => void give(task, recipient.target.id) }));
  return [
    { title: 'Give to…', items: [
      ...(owner.kind === 'human' ? [] : [{ label: 'Me', onSelect: () => void give(task, 'human') }]),
      { label: 'Team – Autark picks', onSelect: () => void give(task, 'team') },
      ...pick(groups.agents),
    ] },
    { title: 'People', items: pick(groups.people) },
  ].filter((section) => section.items.length > 0);
}

/** Done: an unfinished task with parts, or the person's own one without a tool. */
function doneOf(task: TaskView): (() => void) | undefined {
  return !isFinished(task.status) && ((task.steps?.length ?? 0) > 0 || (isMine(task) && !task.widget)) ? () => void finishTask(task, 'done') : undefined;
}

/** Pause, for whoever may (waiting.ts canPause). */
export const mayPause = (task: TaskView): boolean => canPause(task) && can('tasks.pause');

export function menuOfTask(source: Task | TaskView): MenuSection[] {
  const task = asView(source);
  const finished = isFinished(task.status);
  const own = isMine(task) ? todoActions(task) : undefined;
  const sections: MenuSection[] = [];
  if (own?.snooze) {
    const workStart = daySettingsOf(settings.value ?? undefined).workStart;
    sections.push({ title: 'Later', items: snoozeChoices(Date.now(), workStart, dayZone.value).map((choice) => ({ label: choice.label, onSelect: () => void later(task, choice.until, choice.label) })) });
  }
  const first: MenuItem[] = [];
  if (own?.decline) first.push({ label: "Can't do…", onSelect: () => void cantDo(task) });
  if (own?.sendToTeam) first.push({ label: 'Send to team', onSelect: () => void sendToTeam(task) });
  if (own?.onlyMe) first.push({ label: 'Only me', description: 'I do this one; the AI keeps it in view', checked: Boolean(task.private), onSelect: () => void setOnlyMe(task, !task.private) });
  if (own && task.ledger.repeat) first.push({ label: 'Stop repeating', onSelect: () => void stopRepeating(task) });
  if (canOpenChat(task.conversationId)) first.push({ label: 'Open the chat it came from', onSelect: () => openTaskInChat(task) });
  first.push({ label: 'Rename…', onSelect: () => void renameTask(task) });
  first.push({ label: 'Undo file changes', description: 'Files it overwrote, back as before (7 days)', onSelect: () => void rpc.call('tasks.undoFiles', { id: task.id })
    .then((result) => pushToast({ title: result.text, ...(result.ok ? {} : { tone: 'error' as const }) }), (error) => toastError(error, 'Could not undo')) });
  sections.push({ items: first }, ...giveTo(task));
  const done = doneOf(task);
  const reopen = (failed: string) => void act(() => rpc.call('tasks.update', { id: task.id, patch: { status: 'open' } }), failed);
  sections.push({ items: [
    ...(isPaused(task) ? [{ label: 'Resume', onSelect: () => reopen('Could not resume') }] : []),
    ...(mayPause(task) ? [{ label: 'Pause', description: 'Only this task; its agent goes on with the others', onSelect: () => void act(() => rpc.call('tasks.pause', { id: task.id }), 'Could not pause') }] : []),
    ...(done ? [{ label: 'Done', onSelect: done }] : []),
    ...(own?.markDone ? [{ label: 'Done', onSelect: () => void markDoneByHand(task) }] : []),
    ...(finished ? [{ label: 'Reopen', onSelect: () => reopen('Could not reopen') }] : [{ label: 'Drop', onSelect: () => void finishTask(task, 'dropped') }]),
    own?.remove ? { label: 'Remove', danger: true, onSelect: () => void letGoOfTake(task).then((ok) => (ok ? removeOwn(task) : undefined)) } : { label: 'Delete', danger: true, onSelect: () => void deleteTask(task) },
  ] });
  return sections;
}
