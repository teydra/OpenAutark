// What a plugin's own code writes here (scope `plugin`, plugins/host/process.ts), and as whom (25.12.2026). An agent acts on
// what the person says, so nothing a program writes may read as their word: a line and a task of a plugin are the plugin's
// (shared/model/external-contacts.ts pluginAuthor), for the person, for the agents and in the store. It changes only what it
// wrote itself, and a task of its own only until a person lays a hand on it: from then on it is theirs for good
// (tasks/changes.ts takeInHand), and the plugin can still write into its chat.
// The handlers of messages.* and tasks.* come here first for a plugin. Which methods a plugin reaches at all says
// security/plugin-calls.ts.
// How often its tasks may wake an agent says plugin-wakes.ts.
// Owns: who a plugin writes as, what is its own, and what it cannot put on a line or a task. Never: the rules every line and
// task follows (chat and task service), or who wakes for them.

import { WorkforceError } from '../../shared/errors.ts';
import { externalName, isPluginAuthor, pluginAuthor, pluginOf } from '../../shared/model/external-contacts.ts';
import type { Message } from '../../shared/model/chat.ts';
import type { Origin } from '../../shared/model/origin.ts';
import { isHumanActor } from '../../shared/model/people.ts';
import { isFinished, isPaused, type Task, type TaskView } from '../../shared/model/tasks.ts';
import type { ClientScope } from '../../shared/api/protocol.ts';
import type { RuntimeServices } from '../contracts.ts';
import { newTaskFields, taskFields } from '../tasks/fields.ts';
import { TaskRepo, type DeletedTask } from '../tasks/repo.ts';
import { threadOf } from '../tasks/thread.ts';
import { actorOf } from './actor.ts';
import { bad, notFound, optText, type Obj } from './params.ts';
import { costOf, endCost, isAgentWork, onAccount } from './plugin-wakes.ts';
import type { HandlerContext } from './table.ts';

type Ctx = Pick<HandlerContext, 'scope' | 'services'>;

/** A plugin as the one who writes. */
export interface PluginWriter { id: string; title: string; author: string }

/** The plugin whose code makes this call; undefined for everyone else. */
export function pluginIn(scope: ClientScope | undefined): string | undefined {
  return scope?.kind === 'owner' ? scope.plugin : undefined;
}

/** `write` as the plugin that calls, with the title it has now; undefined, and nothing runs, for every other caller. */
export function asPlugin<T>(ctx: Ctx, write: (plugin: PluginWriter) => T | Promise<T>): Promise<T> | undefined {
  const id = pluginIn(ctx.scope);
  return id === undefined ? undefined : writerOf(ctx, id).then(write);
}

async function writerOf(ctx: Ctx, id: string): Promise<PluginWriter> {
  const { plugins, pluginCode } = ctx.services;
  const known = pluginCode?.offers().find((plugin) => plugin.id === id) ?? (await plugins?.list().catch(() => []))?.find((plugin) => plugin.id === id);
  const title = known?.title.trim() || id;
  return { id, title, author: pluginAuthor(id, title) };
}

const no = (message: string, details: Record<string, unknown> = {}) => new WorkforceError('forbidden', message, { details });

/** The first of `keys` that is set is refused, with what a plugin's row has instead. */
export function without(o: Obj, keys: readonly string[], has: string): void {
  for (const key of keys) if (o[key] !== undefined && o[key] !== null) bad(key, `no value on a plugin's ${has}`);
}

// ---------------------------------------------------------------- lines

/** Its own line, to change or to take back; every other line is refused, and so is one in a chat the person here may not write in. */
export function ownLine(ctx: Ctx, plugin: string, messageId: string): Message {
  const message = ctx.services.chats.message(messageId) ?? notFound('Message', { messageId });
  actorOf(ctx).mayAct(message.conversationId);
  if (pluginOf(message.authorId) !== plugin) throw no('A plugin changes only the lines it wrote itself.', { messageId });
  return message;
}

/**
 * Where its line to `id` goes. A task's chat is there from its first line on (tasks/thread.ts), so for a task of its own the
 * plugin names the task and the chat opens now; a to-do in a quest has the quest's, and its lines there say which to-do they mean.
 */
export function placeOf(s: RuntimeServices, plugin: PluginWriter, id: string): { conversationId: string; taskId?: string } {
  return made(plugin, s.tasks.get(id)) ? { conversationId: threadOf(s, id).id, taskId: id } : { conversationId: id };
}

// ---------------------------------------------------------------- tasks

/** What a plugin sets on a task. Not `private` (only the person reads it) and not `sort` (the order of their list). */
const TASK_HAS = "task (title, notes, doneWhen, at, minutes, priority, dependsOn, parentId, kind)";
const NOT_ON_A_TASK = ['private', 'sort', 'status', 'widget', 'conversationId'] as const;

/** A client id of its own: the same word of another plugin, or of the person's window, is another row. The folder's name is written as in the author's id, so no colon in it runs into the client id. */
const ownKey = (plugin: PluginWriter, clientId: string, whose = '') => `plugin:${encodeURIComponent(plugin.id)}${whose && `@${whose}`}:${clientId}`;

/**
 * The client id of a line. The line's id is made of it and is the same on every PC (chat/message-repo.ts messageIdFor), so it
 * says whose PC this is: the same plugin of two CEOs writes two lines into their chat, on two PCs of one person it is one line.
 */
export function lineKey({ numbers }: RuntimeServices, plugin: PluginWriter, clientId: string): string {
  const me = numbers?.self();
  return ownKey(plugin, clientId, me && numbers?.user(me.user)?.ref);
}

/** To whom: the person when nobody is named. A plugin takes no work itself. */
function receiver(o: Obj, otherwise?: string): string {
  const to = optText(o, 'to', { max: 120 }) ?? otherwise ?? bad('to', "an agent's id, 'human' or 'team'");
  if (to === 'me' || isPluginAuthor(to)) bad('to', "an agent's id, 'human' or 'team' (a plugin does no tasks itself)");
  return to;
}

/** Whether this plugin made it. */
const made = (plugin: PluginWriter, task: Task | undefined): boolean => task !== undefined && pluginOf(task.createdBy) === plugin.id;
/** Whether a person laid a hand on it since: theirs for good. */
const isTheirs = (task: Task): boolean => task.ledger.theirs !== undefined;
const theirsNow = (taskId: string) => no('A person took this task in hand, so it is theirs now. The plugin can still write into its chat.', { taskId });

/** The task and every quest it is in, nearest first. */
function* upFrom(s: RuntimeServices, task: Task): Generator<Task> {
  for (let at: Task | undefined = task; at; at = at.parentId ? s.tasks.get(at.parentId) : undefined) yield at;
}

const standsStill = (taskId: string) => no('This task is paused, or the quest it is in, and only a person lets it go on.', { taskId });

/**
 * The quest a to-do goes into is one this plugin made and may still change. A to-do named as the place stands for its quest
 * (tasks/quests.ts questFor). While a quest is paused – Autark does that too, at the spending limit – no work for an agent goes in.
 */
function ownQuest(s: RuntimeServices, plugin: PluginWriter, place: string | null | undefined, forAgent: boolean): void {
  if (!place) return;
  const quest = s.tasks.get(place);
  if (!quest) throw no('A plugin puts to-dos only into a quest it made itself.', { taskId: place });
  for (const task of upFrom(s, quest)) {
    if (!made(plugin, task)) throw no('A plugin puts to-dos only into a quest it made itself.', { taskId: task.id });
    if (isTheirs(task)) throw theirsNow(task.id);
    if (forAgent && isPaused(task)) throw standsStill(task.id);
  }
}

/** An open task this plugin made and no person took in hand, neither it nor a quest it is in. */
export function ownTask(s: RuntimeServices, plugin: PluginWriter, taskId: string): TaskView {
  const task = s.tasks.get(taskId) ?? notFound('Task', { taskId });
  if (!made(plugin, task)) throw no('A plugin changes only the tasks it made itself.', { taskId });
  for (const above of upFrom(s, task)) if (isTheirs(above)) throw theirsNow(above.id);
  if (isFinished(task.status)) throw new WorkforceError('conflict', 'This task is closed, and only a person opens it again.', { details: { taskId } });
  return task;
}

/** Work that stands still, or lies in a quest that does, is neither handed on nor changed. */
function moving(s: RuntimeServices, task: Task): void {
  for (const above of upFrom(s, task)) if (isPaused(above)) throw standsStill(above.id);
}

/** Text that is shown on one line, as one: a second line in it could read as another field, or as somebody else's words. */
const oneLine = (text: string): string => text.replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, ' ').replace(/\p{Bidi_Control}/gu, '').trim();

/** The fields a plugin sends. A title stands between quotation marks wherever it is named, so it holds none itself. */
function plainFields(o: Obj): Obj {
  const out = { ...o };
  if (typeof o.title === 'string') out.title = oneLine(o.title).replace(/["“”„«»＂]/gu, "'");
  if (typeof o.doneWhen === 'string') out.doneWhen = oneLine(o.doneWhen);
  return out;
}

/** Where its tasks come from, as the person reads it. */
const originOf = (plugin: PluginWriter): Origin => ({ source: `plugin:${plugin.id}`, label: `Plugin "${externalName(plugin.author)}"` });

/**
 * What a plugin gets for a task a person deleted: nothing is made, and nothing fails either. A plugin that asks for its to-do on
 * a timer has seldom thought of this case, and an error nobody catches would end its code. The task reads as it was asked for
 * now, dropped at the time it was deleted; none of its old words are kept (tasks/repo.ts).
 */
function deletedView(plugin: PluginWriter, fields: ReturnType<typeof newTaskFields>, to: string, gone: DeletedTask): TaskView & { deleted: true } {
  const owner = isHumanActor(to) ? { assigneeKind: 'human' as const } : to === 'team' ? { assigneeKind: 'team' as const } : { assigneeKind: 'agent' as const, assigneeId: to };
  return {
    id: gone.id, kind: fields.kind ?? 'todo', title: fields.title, notes: fields.notes ?? '', status: 'dropped', ...owner, createdBy: plugin.author,
    priority: fields.priority ?? 0, ledger: { movedAt: gone.at }, sort: gone.at, rev: 0, createdAt: gone.at, updatedAt: gone.at, completedAt: gone.at,
    steps: [], progress: { done: 0, total: 0 }, conversationTitle: '', running: false, deleted: true,
  };
}

export function createAsPlugin(ctx: Ctx, plugin: PluginWriter, o: Obj): Promise<TaskView> {
  without(o, NOT_ON_A_TASK, TASK_HAS);
  const s = ctx.services;
  const to = receiver(o, 'human');
  const fields = newTaskFields(plainFields(o));
  const cost = costOf(to);
  const key = optText(o, 'clientId', { max: 100 });
  const clientId = key ? ownKey(plugin, key) : undefined;
  const repo = new TaskRepo(s.db);
  const again = clientId !== undefined && repo.byClientId(`cli:${clientId}`) !== undefined; // the same task once more (tasks/create.ts): nobody hears of it twice
  const gone = again ? undefined : (clientId ? repo.deleted(`cli:${clientId}`) : undefined)
    ?? (fields.parentId && !repo.get(fields.parentId) ? repo.deletedAs(fields.parentId, `cli:${ownKey(plugin, '')}`) : undefined); // nor does anything go into a quest they deleted
  if (gone) return Promise.resolve(deletedView(plugin, fields, to, gone));
  ownQuest(s, plugin, fields.parentId, cost === 'work');
  return onAccount(s, plugin.id, again ? 'nobody' : cost, fields.parentId, () => s.tasks.createTo({ ...fields, origin: originOf(plugin), ...(clientId ? { clientId } : {}), createdBy: plugin.author }, to));
}

export function updateAsPlugin(ctx: Ctx, plugin: PluginWriter, taskId: string, patch: Obj, rev?: number): TaskView {
  without(patch, NOT_ON_A_TASK, TASK_HAS);
  const s = ctx.services;
  const task = ownTask(s, plugin, taskId);
  const fields = taskFields(plainFields(patch));
  const work = isAgentWork(task); // its agent hears of the change
  if (work) moving(s, task);
  ownQuest(s, plugin, fields.parentId, work);
  return onAccount(s, plugin.id, work ? 'work' : 'nobody', task.id, () => s.tasks.update(task.id, fields, plugin.author, rev));
}

export function giveAsPlugin(ctx: Ctx, plugin: PluginWriter, taskId: string, o: Obj): Promise<TaskView> {
  const s = ctx.services;
  const task = ownTask(s, plugin, taskId);
  moving(s, task);
  const to = receiver(o);
  const note = optText(o, 'note', { max: 4000, multiline: true });
  return onAccount(s, plugin.id, costOf(to), task.id, () => s.tasks.give(task.id, to, plugin.author, note === undefined ? {} : { note: oneLine(note) }));
}

/**
 * Its task ends: done or dropped, with its reason. What a person answers on a task is theirs, so a plugin gives no answer.
 * A quest that closes ends every open to-do in it (tasks/quests.ts closeTodos), so all of them have to be the plugin's own.
 */
export function finishAsPlugin(ctx: Ctx, plugin: PluginWriter, taskId: string, end: { status: 'done' | 'dropped'; note?: string; answer?: unknown }): TaskView {
  without({ answer: end.answer }, ['answer'], 'task when it ends (status, note)');
  const s = ctx.services;
  const task = ownTask(s, plugin, taskId);
  const other = task.steps.find((todo) => !isFinished(todo.status) && (!made(plugin, todo) || isTheirs(todo)));
  if (other) throw no('An open to-do in this quest is not the plugin\'s, and closing the quest would end it too.', { taskId, todoId: other.id });
  const how = { status: end.status, summary: oneLine(end.note ?? '') || (end.status === 'done' ? 'Done' : 'Dropped') };
  return onAccount(s, plugin.id, endCost(s, task), task.id, () => s.tasks.finish(task.id, how, plugin.author));
}
