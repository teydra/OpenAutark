// The person's calls on a task, each with its calm failure message: the one input line (tasks.addLine – the runtime places
// each line: the person's own to-do or an agent's job), a tick, "Later", "Can't do", "Send to team", "Only me", rename,
// a new time, removing one's own to-do; a new, changed or deleted calendar entry. A fresh view goes into the one task map at once; the events follow anyway.
// Owns: these calls. Never: decides what the page shows, renders, or retries a refused call.

import type { ParamsOf } from '../../shared/api/methods.ts';
import type { Attachment } from '../../shared/model/chat.ts';
import type { AddLineResult } from '../../shared/model/task-center.ts';
import type { Task, TaskView } from '../../shared/model/tasks.ts';
import type { CalendarEvent } from '../../shared/model/calendar.ts';
import type { DayView } from '../lib/day-store.ts';
import { linesOf, type PhraseChoice } from '../../shared/model/task-line.ts';
import { newId } from '../../shared/ids.ts';
import type { TextMarks } from '../../shared/voice/marks.ts';
import { pickedScope } from '../lib/local-file-store.ts';
import { UploadRefused } from '../lib/files.ts';
import { isLocalFile } from '../lib/local-files.ts';
import { platform } from '../lib/platform.ts';
import { desktopPort, RpcError, rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { dropTask, putTask } from '../lib/task-map.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { checkAnswer, tickRow } from '../../shared/model/task-check.ts';

export async function attempt<T>(call: () => Promise<T>, failed: string): Promise<T | undefined> {
  try { return await call(); } catch (error) { toastError(error, failed); return undefined; }
}

/** A call that answers the task's fresh view: it goes into the one task map at once. Undefined: refused (a toast said so). */
export async function act(call: () => Promise<TaskView>, failed: string): Promise<TaskView | undefined> {
  const view = await attempt(call, failed);
  if (view) putTask(view);
  return view;
}

/** The PC will never take it as it is: another try with the same words is refused again. */
export const refusedForGood = (error: unknown): boolean =>
  error instanceof UploadRefused || (error instanceof RpcError && ['bad_request', 'forbidden', 'not_found'].includes(error.code));

/** The raw text goes to the one task door. Answers the tasks that stand, the lines that did not and whether the files reached none (`keepFiles`); undefined: not known.
 *  A lost answer says nothing about the PC: `wait` may take the line under the same id, then it answers 'waits'. */
export async function sendLine(
  text: string, choice: PhraseChoice, files: readonly Attachment[] = [], marks?: TextMarks, wait?: (id: string) => Promise<boolean>, id = newId('up'),
): Promise<AddLineResult | 'waits' | undefined> {
  return attempt<AddLineResult | 'waits'>(async () => {
    try { return await postLine(id, text, choice, files, marks); }
    catch (error) {
      if (error instanceof RpcError && error.code === 'unavailable' && await wait?.(id)) return 'waits';
      if (refusedForGood(error)) {
        toastError(error, 'Could not add it');
        const rows = linesOf(text);
        return { tasks: [], failed: rows.length > 1 ? rows.map(({ line }) => line) : [text], keepFiles: true };
      }
      throw error;
    }
  }, 'Could not add it');
}

/** A retry uses the very same id (also after a restart). The outbox needs the error, not a toast. */
export async function postLine(clientId: string, text: string, choice: PhraseChoice, files: readonly Attachment[], marks?: TextMarks): Promise<AddLineResult> {
  if (files.some((file) => isLocalFile(file.fileId))) throw new Error('The task still has files on this device.');
  const attached = files.length ? { attachments: files.map((file) => ({ fileId: file.fileId, ...(file.name ? { name: file.name } : {}) })) } : {};
  const scope = pickedScope();
  const result = await rpc.call('tasks.addLine', {
    text, clientId, ...attached, ...(marks && can('voice.best') ? { marks } : {}), // a PC from before 2.1.114 knows neither
    ...(choice.picked !== null ? { picked: choice.picked } : {}), ...(choice.dropped.size ? { dropped: [...choice.dropped] } : {}),
  });
  if (pickedScope() === scope) for (const task of result.tasks) putTask(task);
  return result;
}

/** The row's check: finishes the to-do with the answer its widget takes. False when it failed or has no check. */
export async function tick(task: Task): Promise<boolean> {
  const check = checkAnswer(task);
  if (!check) return false;
  if (platform === 'desktop') {
    if (!desktopPort?.peek()) return false; // never queue a check across a desktop reconnect
    return Boolean(await act(() => rpc.call('todos.tickDesktop', { ...tickRow(task), clientId: newId('up') }), 'Could not complete'));
  }
  return Boolean(await act(() => rpc.call('tasks.finish', { id: task.id, clientId: newId('up'), ...(check.answer === undefined ? {} : { answer: check.answer }) }), 'Could not complete'));
}

/** "Later": the to-do's time moves to `until`. */
export async function later(task: Task, until: number, label: string): Promise<void> {
  const view = await act(() => rpc.call('todos.snooze', { id: task.id, until }), "Couldn't move it");
  if (view) pushToast({ title: view.at === until ? `Later: ${label}` : 'Later: at its deadline' }, 3000);
}

export async function stopRepeating(task: Task): Promise<void> {
  await act(() => rpc.call('todos.stopRepeating', { id: task.id }), 'Could not stop it');
}

/** "Can't do": declined with a reason; the one who asked hears why. */
export async function decline(task: Task, reason: string): Promise<boolean> {
  return Boolean(await act(() => rpc.call('todos.decline', { id: task.id, reason, clientId: newId('up') }), 'Could not decline'));
}

/** "Send to team": Autark picks the owner now. */
export async function sendToTeam(task: Task): Promise<void> {
  if (await act(() => rpc.call('tasks.give', { id: task.id, to: 'team' }), 'Could not give it on')) pushToast({ title: 'Given on' }, 3000);
}

type Patch = ParamsOf<'tasks.update'>['patch'];

/** One tasks.update (`guard`: with the task's rev – a concurrent change of the words is never silently overwritten). */
async function change(task: Task, patch: Patch, failed: string, guard = false): Promise<boolean> {
  return Boolean(await act(() => rpc.call('tasks.update', { id: task.id, ...(guard ? { rev: task.rev } : {}), patch }), failed));
}

/** "Only me": the person does it; the AI keeps it in view and never takes it over. */
export const setOnlyMe = (task: Task, only: boolean) => change(task, { private: only }, 'Could not change it');
export const rename = (task: Task, title: string) => change(task, { title }, 'Could not rename it', true);
export const setTime = (task: Task, at: number | null) => change(task, { at }, 'Could not set the time');

/** "Remove" on a to-do the person added or a plugin made: gone at once. */
export async function removeOwn(task: Task): Promise<void> {
  const done = await attempt(() => rpc.call('todos.remove', { id: task.id }), 'Could not remove it');
  if (done) dropTask(task.id);
}

/** A new calendar entry: an appointment (`company`: the company calendar's) or the person's to-do at that time. */
export async function addEntry(entry: { title: string; notes: string; startAt: number; endAt: number; allDay: boolean; kind: 'event' | 'todo'; company: boolean }): Promise<boolean> {
  const { title, notes, startAt, endAt, allDay, kind, company } = entry;
  const result = await attempt(() => rpc.call('calendar.add', {
    text: notes ? `${title}\n${notes}` : title, startAt, kind, company, clientId: newId('up'),
    ...(allDay && kind === 'todo' ? {} : { endAt }), ...(allDay ? { allDay } : {}), // a to-do of a whole day has no length
  }), 'Could not add it');
  if (result?.task) putTask(result.task);
  return Boolean(result);
}

/** A moved or edited entry; `view` is the calendar's range that shows it at once. */
export async function moveRow(row: CalendarEvent, startAt: number, endAt: number, patch: { title?: string; notes?: string; allDay?: boolean } = {}, view?: DayView): Promise<boolean> {
  const event = await attempt(() => rpc.call('calendar.move', { id: row.id, startAt, endAt, rev: row.rev, ...patch }), "Couldn't change it");
  if (event) view?.upsert(event);
  return Boolean(event);
}

export async function removeRow(row: CalendarEvent): Promise<boolean> {
  return (await attempt(() => rpc.call('calendar.remove', { id: row.id }).then(() => true), 'Could not delete it')) === true;
}
