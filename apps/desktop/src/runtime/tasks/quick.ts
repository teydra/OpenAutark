// The one intake of a person's line (Quests round 20.11.2026, quickCreate – the function tasks.addLine runs per line:
// the Tasks page's field, a clicked calendar slot, the phone's bubble and to-do button, the float bar, a colleague's
// device). Rebuild tasks P5 (30.11.2026, owner's answer Q1): a typed job goes to the person's assistant
// (day/assistant.ts) – it stands at once as the assistant's own task (title = first line, notes = the rest –
// todo-draft.ts –, the files kept on its row, a time the person gave in its notes: agent work has no time of its own),
// and the assistant does it or splits it into parts and hands them on. Task router (07.12.2026): it goes to "team"
// instead – stored at once, placed by the router (tasks/give.ts), the assistant one candidate among the others. A line with a time the person confirmed (a phrase
// they used, a calendar slot – `at`) goes on their own calendar: it is their own to-do, as before P5, their assistant woken
// once to sort it (it may hand on what an agent can do). "Only me" (`private` – the line's own choice, else Settings ›
// day.aiHelps off) makes it the person's own to-do: chat-free, a plain "Done" widget, in the quest they picked, at the
// time they confirmed (`at`/`minutes`); their assistant is woken once to sort it into a quest or give it a time and never
// hands it on. Without an assistant (none hired, no manager either) the line is the person's own to-do too – nothing is
// lost. Send to…: a `target` other than "me" hands it straight to that agent, branch, team or person
// (handOver) with `priority`, `spaceId`, the picked quest and its files; a time and length go with it to a colleague.
// Every task made here gets the person's words with the files as its first log line (its room – a part's: its top
// task's), delivered to nobody: its owner hears of the task once (lifecycle.created). A retried post (same clientId)
// answers the first task and makes and wakes nothing again.
// Owns: that flow, the default receiver and the first line. Never: guesses a time or a widget, or calls a model.

import { HUMAN_ID } from '../../shared/ids.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { isPersonId } from '../../shared/model/people.ts';
import type { Attachment } from '../../shared/model/chat.ts';
import { ORIGINS, type Origin } from '../../shared/model/origin.ts';
import { daySettingsOf } from '../../shared/model/day-settings.ts';
import type { CreateTaskInput, TaskView } from '../../shared/model/tasks.ts';
import type { QuickTaskParams, QuickTaskResult, QuickTaskTarget } from '../../shared/model/task-center.ts';
import type { RuntimeServices } from '../contracts.ts';
import { wakeAssistant } from '../day/assistant.ts';
import { checkMayGive } from '../people/task-rules.ts';
import { dayZone } from '../day/clock.ts';
import { todoWhen } from '../context/time.ts';
import type { CreateOptions } from './create.ts';
import { TaskRepo } from './repo.ts';
import { ownRequest, threadOf } from './thread.ts';
import { restNotes } from './todo-draft.ts';

export const MAX_QUICK_TEXT = 8000;

type Deps = Pick<RuntimeServices, 'db' | 'clock' | 'chats' | 'tasks' | 'org' | 'wakes'> & Partial<Pick<RuntimeServices, 'settings' | 'people' | 'log'>>;
/** The line as the service gets it: the files already resolved to stored attachments; origin (runtime only, tasks/line.ts): where it came from. */
export type QuickInput = Omit<QuickTaskParams, 'attachments'> & { attachments?: Attachment[]; origin?: Origin };
type CreatingTasks = {
  create(input: CreateTaskInput & { createdBy: string }, options?: CreateOptions): TaskView;
  createTo(input: Omit<CreateTaskInput, 'assigneeKind' | 'assigneeId'> & { createdBy: string }, to: string, options?: CreateOptions & { team?: string }): Promise<TaskView>;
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

/** One line of tasks.addLine as a task now – their assistant's, whom they sent it to, or their own (see the header). */
export async function quickCreate(s: Deps, input: QuickInput, by: string): Promise<QuickTaskResult> {
  const text = input.text.trim();
  const attachments = input.attachments ?? [];
  if (!text && !attachments.length) throw new WorkforceError('bad_request', 'Type what should be done.');
  if (text.length > MAX_QUICK_TEXT) throw new WorkforceError('bad_request', 'That is too long for one task.');
  const clientId = input.clientId ? `qt:${by}:${input.clientId}` : undefined;
  const sent = clientId ? new TaskRepo(s.db).byClientId(clientId) : undefined;
  if (sent) return { task: s.tasks.get(sent.id) ?? (sent as TaskView) };
  const title = excerpt(text.split(/\r?\n/)[0].trim() || attachments[0]?.name || 'Files', 120);
  const line: Line = { title, notes: text ? restNotes(text, title) : '', attachments, ...(clientId ? { clientId } : {}) };
  const onlyMe = input.private ?? !aiHelps(s); // the line's own choice wins (the UI always sends it)
  // A time the person confirmed (a phrase they used, a calendar slot) puts the line on their own calendar: theirs.
  const target = input.target && input.target.kind !== 'me' ? input.target : !input.target && !onlyMe && input.at === undefined ? defaultReceiver(s, by) : undefined;
  if (target) {
    const task = await handOver(s, { ...input, target }, line, by);
    firstLine(s, task.id, text, attachments, by);
    return { task: s.tasks.get(task.id) ?? task };
  }
  const task = (s.tasks as unknown as CreatingTasks).create({
    origin: input.origin ?? ORIGINS.todoList, title, notes: line.notes, widget: { type: 'confirm', instructions: title },
    assigneeKind: 'human', ...(isPersonId(by) ? { assigneeId: by } : {}), createdBy: by,
    ...(input.at !== undefined ? { at: input.at } : {}), ...(input.minutes !== undefined ? { minutes: input.minutes } : {}),
    ...(input.quest ? { parentId: input.quest } : {}), ...(onlyMe ? { private: true } : {}), ...(attachments.length ? { files: attachments } : {}),
  }, clientId ? { clientId } : {});
  firstLine(s, task.id, text, attachments, by);
  const assistantId = wakeAssistant(s, isPersonId(by) ? by : HUMAN_ID, [{ taskId: task.id, text, timed: input.at !== undefined }], 'tasks.addLine');
  return { task: s.tasks.get(task.id) ?? task, ...(assistantId ? { assistantId } : {}) };
}

/** "Only me" by default is off while the assistant helps with the lines (Settings › day.aiHelps, default on; unreadable: on). */
function aiHelps(s: Deps): boolean {
  try { return daySettingsOf(s.settings?.get()).aiHelps; } catch { return true; }
}

/**
 * The person's words with the files as the task's first log line, in its room (made now – threadOf), delivered to nobody
 * (`deliver: false`: no wake, no notice – the owner hears of the task once). A line that cannot be written is logged; the
 * task stands anyway.
 */
function firstLine(s: Deps, taskId: string, text: string, attachments: Attachment[], by: string): void {
  try {
    const room = threadOf(s, taskId, by).id;
    s.chats.send({
      conversationId: room, body: text || attachments.map((file) => file.name).join(', '), authorId: by, authorKind: 'human', taskId, deliver: false,
      ...(attachments.length ? { attachments } : {}),
    });
    ownRequest(s, taskId); // its agent owner's own when it has one already; else give.ts tellGiven marks it once placed
  } catch (error) {
    s.log?.warn('the first line of a new task was not written', { taskId, error: String(error) });
  }
}

/** The person's pick – an agent (their assistant by default), a manager's branch, a team or (the owner's) a colleague. */
async function handOver(s: Deps, input: QuickInput & { target: QuickTaskTarget }, line: Line, by: string): Promise<TaskView> {
  const tasks = s.tasks as unknown as CreatingTasks;
  const { target } = input;
  const options = line.clientId ? { clientId: line.clientId } : {};
  const fields = { title: line.title, notes: line.notes, createdBy: by, ...(input.priority !== undefined ? { priority: input.priority } : {}), ...(input.quest ? { parentId: input.quest } : {}) };
  if (target.kind === 'person') {
    const person = target.id.trim();
    const when = { ...(input.at !== undefined ? { at: input.at } : {}), ...(input.minutes !== undefined ? { minutes: input.minutes } : {}) };
    const files = line.attachments.length ? { files: line.attachments } : {};
    return tasks.createTo({ ...fields, ...when, ...files, origin: input.origin ?? ORIGINS.intake }, person, options);
  }
  // Agent work has no time of its own: the one the person gave stays in the notes, with whose it is.
  const given = input.at !== undefined ? `Time the person gave it: ${todoWhen({ at: input.at, ...(input.minutes !== undefined ? { minutes: input.minutes } : {}) }, dayZone(s), s.clock.now())}` : '';
  const own = { ...fields, notes: [line.notes, given].filter(Boolean).join('\n\n'), origin: input.origin ?? ORIGINS.intake, ...(input.spaceId ? { spaceId: input.spaceId } : {}), ...(line.attachments.length ? { files: line.attachments } : {}) };
  if (input.spaceId && !s.org.spaces().some((space) => space.id === input.spaceId)) throw new WorkforceError('not_found', 'Space not found.', { details: { spaceId: input.spaceId } });
  if (target.kind === 'team') return tasks.createTo(own, 'team', { ...options, team: target.id });
  const agent = s.org.get(target.id);
  if (!agent || agent.archivedAt !== undefined) throw new WorkforceError('not_found', 'Agent not found.', { details: { agentId: target.id } });
  return tasks.createTo(own, agent.id, options);
}
