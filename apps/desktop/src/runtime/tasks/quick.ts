// The one intake of a person's line (Quests round 20.11.2026, quickCreate – the function tasks.addLine runs per line:
// the Tasks page's field, a clicked calendar slot, the phone's bubble and to-do button, the float bar, a colleague's
// device). A line that names nobody goes to "team" (task router, 07.12.2026): stored at once (title = first line, notes =
// the rest – todo-draft.ts –, the files kept on its row, a time the person gave in its notes: agent work has no time of
// its own) and placed by the router (tasks/give.ts); no agent is a fixed first stop. A line with a time the person
// confirmed (a phrase they used, a calendar slot – `at`) goes on their own calendar: it is their own to-do. Settings ›
// day.aiHelps off makes every line the person's own to-do too ("Only me"): chat-free, a
// plain "Done" widget, in the quest they picked, at the time they confirmed (`at`/`minutes`). A line that stays theirs
// wakes nobody; without any agent every line stays theirs – nothing is lost. The line itself names no owner (08.12.2026:
// the add-task box has no chooser); "team" goes through handOver with `priority`, `spaceId`, the picked quest and its files.
// Every task made here gets the person's words with the files as its first log line (its room – a part's: its top
// task's), delivered to nobody: its owner hears of the task once (lifecycle.created). A retried post
// (same clientId) answers the first task and makes and wakes nothing again.
// Owns: that flow, the default receiver and the first line. Never: guesses a time or a widget, or calls a model.

import { HUMAN_ID } from '../../shared/ids.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { isPersonId } from '../../shared/model/people.ts';
import type { Attachment } from '../../shared/model/chat.ts';
import { ORIGINS, type Origin } from '../../shared/model/origin.ts';
import { daySettingsOf } from '../../shared/model/day-settings.ts';
import type { CreateTaskInput, Task, TaskView } from '../../shared/model/tasks.ts';
import { LINE_TEXT_MAX, type QuickTaskParams, type QuickTaskResult, type QuickTaskTarget } from '../../shared/model/task-center.ts';
import type { RuntimeServices } from '../contracts.ts';
import { checkMayGive } from '../people/task-rules.ts';
import type { CreateOptions } from './create.ts';
import { mergeFiles } from './draft.ts';
import { TaskRepo } from './repo.ts';
import { threadOf } from './thread.ts';
import { restNotes } from './todo-draft.ts';

type Deps = Pick<RuntimeServices, 'db' | 'clock' | 'chats' | 'tasks' | 'org' | 'wakes'> & Partial<Pick<RuntimeServices, 'settings' | 'people' | 'log' | 'numbers' | 'bus'>>;
/** The line as the service gets it: the files already resolved to stored attachments; origin (runtime only, tasks/line.ts): where it came from. */
export type QuickInput = Omit<QuickTaskParams, 'attachments'> & { attachments?: Attachment[]; origin?: Origin; /** The draft line this is the Send of (draft.ts): its row becomes the task. */ takeDraft?: Task; /** The Send names a draft's task id that this PC has no row of yet (the draft was written through another PC): the task is made under that id. */ named?: { id: string; clientId: string } };
type CreatingTasks = {
  create(input: CreateTaskInput & { createdBy: string }, options?: CreateOptions): TaskView;
  createToNow(input: Omit<CreateTaskInput, 'assigneeKind' | 'assigneeId'> & { createdBy: string }, to: string, options?: CreateOptions & { team?: string }): TaskView;
};
type Line = { title: string; notes: string; attachments: Attachment[]; clientId?: string; takeDraft?: Task; named?: { id: string; clientId: string } };

/** The files a to-do was posted with (its row's files; empty for any other task). */
export function quickFiles(db: Deps['db'], taskId: string): Attachment[] {
  try { return new TaskRepo(db).get(taskId)?.files ?? []; } catch { return []; }
}

/**
 * Who gets a line that names nobody and is not "Only me" (task router, 07.12.2026): "team" – the router picks its owner
 * (tasks/give.ts pickOwner), the assistant one candidate among the others, not a hard-wired first stop. Without an agent
 * `by` may give work to (none at all, or a colleague without agents of theirs) nobody: it stays theirs.
 */
export function defaultReceiver(s: Pick<RuntimeServices, 'org' | 'db' | 'chats'> & Partial<Pick<RuntimeServices, 'people'>>, by: string = HUMAN_ID): QuickTaskTarget | undefined {
  const may = (id: string) => { try { checkMayGive(s, by, { kind: 'agent', id }); return true; } catch { return false; } };
  return s.org.list().some((agent) => agent.archivedAt === undefined && (!isPersonId(by) || may(agent.id))) ? { kind: 'team', id: '' } : undefined;
}

/** One line of tasks.addLine as a task now – the router's to place or their own (see the header). */
export async function quickCreate(s: Deps, input: QuickInput, by: string): Promise<QuickTaskResult> {
  const made = await prepareQuick(s, input, by);
  return made.finish();
}

/** quickCreate without a wait: every step is a write on this PC's database, so a send of several lines runs it in one transaction (tasks/line.ts). */
export function quickCreateNow(s: Deps, input: QuickInput, by: string): QuickTaskResult {
  return prepareQuick(s, input, by).finish();
}

/** One creation rule; only the ordinary send gives an immediate router pick a turn before it writes the first line. */
function prepareQuick(s: Deps, input: QuickInput, by: string): { finish(): QuickTaskResult } {
  const text = input.text.trim();
  const draft = input.takeDraft; // this send is a draft line's Send (tasks/draft.ts): its row becomes the task, its files stay on it
  const attachments = draft || input.named ? mergeFiles(draft?.files, input.attachments) : input.attachments ?? [];
  if (!text && !attachments.length) throw new WorkforceError('bad_request', 'Type what should be done.');
  if (text.length > LINE_TEXT_MAX) throw new WorkforceError('bad_request', 'That is too long for one task.');
  const clientId = input.clientId ? `qt:${by}:${input.clientId}` : undefined;
  const named = draft ? undefined : input.named;
  const found = clientId && !draft ? new TaskRepo(s.db).byClientId(clientId) : undefined;
  if (found) return { finish: () => ({ task: s.tasks.get(found.id) ?? (found as TaskView) }) };
  const taking = draft; // a draft has no client key: it is found by its id only (line.ts), never by a clientId
  const title = excerpt(text.split(/\r?\n/)[0].trim() || attachments[0]?.name || 'Files', 120);
  const line: Line = { title, notes: text ? restNotes(text, title) : '', attachments, ...(clientId ? { clientId } : {}), ...(taking ? { takeDraft: taking } : {}), ...(named ? { named } : {}) };
  const onlyMe = !aiHelps(s);
  // A time the person confirmed (a phrase they used, a calendar slot) puts the line on their own calendar: theirs.
  const target = !onlyMe && input.at === undefined ? defaultReceiver(s, by) : undefined;
  if (target) {
    const task = handOver(s, { ...input, target }, line, by);
    return { finish: () => finishQuick(s, task, text, attachments, by) };
  }
  const task = (s.tasks as unknown as CreatingTasks).create({
    origin: input.origin ?? ORIGINS.todoList, title, notes: line.notes, widget: { type: 'confirm', instructions: title },
    assigneeKind: 'human', ...(isPersonId(by) ? { assigneeId: by } : {}), createdBy: by,
    ...(input.at !== undefined ? { at: input.at } : {}), ...(input.minutes !== undefined ? { minutes: input.minutes } : {}),
    ...(input.quest ? { parentId: input.quest } : {}), ...(onlyMe ? { private: true } : {}), ...(attachments.length ? { files: attachments } : {}),
  }, { ...(clientId ? { clientId } : {}), ...(taking ? { takeDraft: taking } : {}), ...(named ? { named } : {}) });
  return { finish: () => finishQuick(s, task, text, attachments, by) };
}

function finishQuick(s: Deps, task: TaskView, text: string, attachments: Attachment[], by: string): QuickTaskResult {
  firstLine(s, task.id, text, attachments, by);
  return { task: s.tasks.get(task.id) ?? task };
}

/** "Only me" by default is off while Autark picks who does each line (Settings › day.aiHelps, default on; unreadable: on). */
function aiHelps(s: Deps): boolean {
  try { return daySettingsOf(s.settings?.get()).aiHelps; } catch { return true; }
}

/**
 * The person's words with the files as the task's first log line, in its room (made now – threadOf), delivered to nobody
 * (`deliver: false`: no wake, no notice – the owner hears of the task once). A line that cannot be written is logged; the task stands anyway.
 */
function firstLine(s: Deps, taskId: string, text: string, attachments: Attachment[], by: string): void {
  try {
    const room = threadOf(s, taskId, by).id;
    const names = attachments.map((file) => file.name).join(', ');
    s.chats.send({
      conversationId: room, body: text || names, authorId: by, authorKind: 'human', taskId, deliver: false,
      ...(attachments.length ? { attachments } : {}),
    });
  } catch (error) {
    s.log?.warn('the first line of a new task was not written', { taskId, error: String(error) });
  }
}

/** "team": the router places the line (tasks/give.ts) – no time of its own: a line with one stays the person's. */
function handOver(s: Deps, input: QuickInput & { target: QuickTaskTarget }, line: Line, by: string): TaskView {
  const tasks = s.tasks as unknown as CreatingTasks;
  const options = { ...(line.clientId ? { clientId: line.clientId } : {}), ...(line.takeDraft ? { takeDraft: line.takeDraft } : {}), ...(line.named ? { named: line.named } : {}) };
  if (input.spaceId && !s.org.spaces().some((space) => space.id === input.spaceId)) throw new WorkforceError('not_found', 'Space not found.', { details: { spaceId: input.spaceId } });
  const own = {
    title: line.title, notes: line.notes, createdBy: by, origin: input.origin ?? ORIGINS.intake,
    ...(input.priority !== undefined ? { priority: input.priority } : {}), ...(input.quest ? { parentId: input.quest } : {}),
    ...(input.spaceId ? { spaceId: input.spaceId } : {}), ...(line.attachments.length ? { files: line.attachments } : {}),
  };
  return tasks.createToNow(own, 'team', { ...options, team: input.target.id });
}
