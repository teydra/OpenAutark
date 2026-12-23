// The one intake of a person's line (quickCreate – run per line by tasks.addLine: Tasks page, calendar slot, phone
// bubble and to-do button, float bar, a colleague's device). A line that names nobody goes to "team": stored at once
// (title = first line, notes = the rest, files on its row, a time the person gave in its notes) and placed by the router
// (tasks/give.ts handOver with priority, spaceId, quest and files). A line with a time the person confirmed (`at`) is
// their own to-do on their calendar; with day.aiHelps off, or without any agent, every line is their own ("Only me":
// chat-free, a plain "Done" widget) and wakes nobody. Every task gets the person's words with the files as its first
// room line, delivered to nobody (its owner hears once, lifecycle.created). A retry (same clientId) answers the first
// task and makes nothing again. A line that lists asks is a quest with one to-do per ask (2#38, eachAsk).
// Owns: that flow, the default receiver and the first line. Never: guesses a time or a widget, or calls a model.

import { HUMAN_ID } from '../../shared/ids.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { isPersonId } from '../../shared/model/people.ts';
import type { Attachment } from '../../shared/model/chat.ts';
import type { TextMarks } from '../../shared/voice/marks.ts';
import { ORIGINS, type Origin } from '../../shared/model/origin.ts';
import { daySettingsOf } from '../../shared/model/day-settings.ts';
import { isFinished, type CreateTaskInput, type TaskView } from '../../shared/model/tasks.ts';
import { LINE_TEXT_MAX, type QuickTaskParams, type QuickTaskResult, type QuickTaskTarget } from '../../shared/model/task-center.ts';
import type { RuntimeServices } from '../contracts.ts';
import { checkMayGive } from '../people/task-rules.ts';
import type { CreateOptions } from './create.ts';
import { TaskRepo } from './repo.ts';
import { threadOf } from './thread.ts';
import { asksOf } from './asks.ts';
import { lineHeard } from './line-heard.ts';
import { lineTitle, restNotes } from './line-words.ts';

type Deps = Pick<RuntimeServices, 'db' | 'clock' | 'chats' | 'tasks' | 'org' | 'wakes'> & Partial<Pick<RuntimeServices, 'settings' | 'people' | 'log'>>;
/** The line as the service gets it: the files already resolved to stored attachments; origin (runtime only, tasks/line.ts): where it came from; readOn (runtime only): the devices row it was written on, for its first line. */
export type QuickInput = Omit<QuickTaskParams, 'attachments'> & { attachments?: Attachment[]; origin?: Origin; marks?: TextMarks; readOn?: string };
type CreatingTasks = {
  create(input: CreateTaskInput & { createdBy: string }, options?: CreateOptions): TaskView;
  createTo(input: Omit<CreateTaskInput, 'assigneeKind' | 'assigneeId'> & { createdBy: string }, to: string, options?: CreateOptions): Promise<TaskView>;
};
type Line = { title: string; notes: string; attachments: Attachment[]; clientId?: string };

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
  const text = input.text.trim();
  const attachments = input.attachments ?? [];
  if (!text && !attachments.length) throw new WorkforceError('bad_request', 'Type what should be done.');
  if (text.length > LINE_TEXT_MAX) throw new WorkforceError('bad_request', 'That is too long for one task.');
  const clientId = input.clientId ? `qt:${by}:${input.clientId}` : undefined;
  const sent = clientId ? new TaskRepo(s.db).byClientId(clientId) : undefined;
  if (sent) return { task: s.tasks.get(sent.id) ?? (sent as TaskView) };
  const title = lineTitle(text || attachments[0]?.name || 'Files');
  const line: Line = { title, notes: text ? restNotes(text, title) : '', attachments, ...(clientId ? { clientId } : {}) };
  const onlyMe = !aiHelps(s);
  // A time the person confirmed (a phrase they used, a calendar slot) puts the line on their own calendar: theirs.
  if (!onlyMe && input.at === undefined && defaultReceiver(s, by)) {
    const task = await handOver(s, input, line, by);
    firstLine(s, task.id, text, attachments, by, input);
    if (!input.quest && input.marks) void spokenAsks(s, input, task, text, by);
    else if (!input.quest) await eachAsk(s, input, task, text, by);
    return { task: s.tasks.get(task.id) ?? task };
  }
  const task = (s.tasks as unknown as CreatingTasks).create({
    origin: input.origin ?? ORIGINS.todoList, title, notes: line.notes, widget: { type: 'confirm', instructions: title },
    assigneeKind: 'human', ...(isPersonId(by) ? { assigneeId: by } : {}), createdBy: by,
    ...(input.at !== undefined ? { at: input.at } : {}), ...(input.minutes !== undefined ? { minutes: input.minutes } : {}),
    ...(input.quest ? { parentId: input.quest } : {}), ...(onlyMe ? { private: true } : {}), ...(attachments.length ? { files: attachments } : {}),
  }, clientId ? { clientId } : {});
  firstLine(s, task.id, text, attachments, by, input);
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
function firstLine(s: Deps, taskId: string, text: string, attachments: Attachment[], by: string, { marks, readOn }: Pick<QuickInput, 'marks' | 'readOn'>): void {
  try {
    const room = threadOf(s, taskId, by).id;
    const names = attachments.map((file) => file.name).join(', ');
    s.chats.send({
      conversationId: room, body: text || names, authorId: by, authorKind: 'human', taskId, deliver: false,
      ...(attachments.length ? { attachments } : {}), ...(marks ? { marks } : {}), ...(readOn ? { readOn } : {}),
    });
  } catch (error) {
    s.log?.warn('the first line of a new task was not written', { taskId, error: String(error) });
  }
}

/** "team": the router places the line (tasks/give.ts) – no time of its own: a line with one stays the person's. */
async function handOver(s: Deps, input: QuickInput, line: Line, by: string): Promise<TaskView> {
  const tasks = s.tasks as unknown as CreatingTasks;
  if (input.spaceId && !s.org.spaces().some((space) => space.id === input.spaceId)) throw new WorkforceError('not_found', 'Space not found.', { details: { spaceId: input.spaceId } });
  const own = {
    title: line.title, notes: line.notes, createdBy: by, origin: input.origin ?? ORIGINS.intake,
    ...(input.priority !== undefined ? { priority: input.priority } : {}), ...(input.quest ? { parentId: input.quest } : {}),
    ...(input.spaceId ? { spaceId: input.spaceId } : {}), ...(line.attachments.length ? { files: line.attachments } : {}),
  };
  return tasks.createTo(own, 'team', line.clientId ? { clientId: line.clientId } : {});
}

/**
 * 2#38 ("never lose an ask"): a line that lists asks (tasks/asks.ts) is a quest – the line itself, placed as above – with
 * each ask a to-do of its own in it, each placed by the router too, so none hangs on one owner reading the whole line. A
 * to-do that cannot be made is logged; the line's own task holds every word anyway.
 */
export const STEPS_PLACED_SEPARATELY = 'The steps in this line are placed separately, each as a to-do in this quest with its own owner – this task holds the whole line and its quest; I do not redo the steps.';

async function eachAsk(s: Deps, input: QuickInput, quest: TaskView, text: string, by: string): Promise<void> {
  const asks = asksOf(text);
  if (asks.length < 2) return;
  const tasks = s.tasks as unknown as CreatingTasks;
  // The line's own task acts as the quest: its owner must not redo the steps, each of which is placed with its own owner.
  try {
    const own = s.tasks.get(quest.id)?.notes ?? quest.notes ?? '';
    s.tasks.update(quest.id, { notes: `${own ? `${own}\n\n` : ''}${STEPS_PLACED_SEPARATELY}` }, by);
  } catch (error) {
    s.log?.warn('a quest line was not marked as placed in steps', { taskId: quest.id, error: String(error) });
  }
  for (const [index, ask] of asks.entries()) {
    try {
      await tasks.createTo({
        title: excerpt(ask, 120), notes: `Ask ${index + 1} of ${asks.length} in the person's line: ${excerpt(text, 600)}`,
        createdBy: by, origin: input.origin ?? ORIGINS.intake, parentId: quest.id,
        ...(input.spaceId ? { spaceId: input.spaceId } : {}),
      }, 'team');
    } catch (error) {
      s.log?.warn('an ask of a line did not become its own to-do', { taskId: quest.id, ask, error: String(error) });
    }
  }
}

/** 2.1.114: a spoken line's asks are read from its better words, seconds after the to-do stands (at most a minute); one finished meanwhile gets none. */
async function spokenAsks(s: Deps, input: QuickInput, quest: TaskView, text: string, by: string): Promise<void> {
  try {
    const better = await lineHeard(s, quest.id);
    if (!isFinished(s.tasks.get(quest.id)?.status ?? 'dropped')) await eachAsk(s, input, quest, better?.trim() || text, by);
  } catch (error) {
    s.log?.warn('the asks of a spoken line were not read', { taskId: quest.id, error: String(error) });
  }
}
