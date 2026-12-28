// Where a plugin's words reach an agent through a chat: the title of its task's room, and the status lines there ("Part: …",
// "Title: … · Done when: …", "Done · <what came out>"). Such a line is stored in the runtime's name with the words inside it, because
// the person's window shows it so; for a model it says whose words it holds. A line that holds none – a day, "Notes updated" –
// stays as it is, so nothing a person did reads as the plugin's.
// Owns: whose words a room's title, a status line and the ask of a task hold. Never: changes a stored line, or anything the window shows.

import type { RuntimeServices } from '../contracts.ts';
import type { Message } from '../../shared/model/chat.ts';
import type { Task } from '../../shared/model/tasks.ts';
import { externalName, isPluginAuthor } from '../../shared/model/external-contacts.ts';
import { excerpt, isPrivatePhoneCall } from '../../shared/text/chat-names.ts';
import { lineOf, saidTitle } from '../../shared/text/plugin-label.ts';

type Tasks = Partial<Pick<RuntimeServices, 'tasks'>>;

function taskOf(services: Tasks, id: unknown): Task | undefined {
  if (typeof id !== 'string') return undefined;
  try { return services.tasks?.get(id); } catch { return undefined; }
}

/** The plugin that made the task whose room `chatId` is (a room has its task's id); undefined for every other chat. */
export function roomMaker(services: Tasks, chatId: string): string | undefined {
  const by = taskOf(services, chatId)?.createdBy;
  return isPluginAuthor(by) ? by : undefined;
}

/** A chat's title in quotation marks, with the plugin in front when it is the title of a plugin's task. */
export function roomTitle(services: Tasks & Partial<Pick<RuntimeServices, 'chats'>>, chatId: string, title: string): string {
  // A saved turn or activity log may pass the original title instead of the viewer's label.
  if (isPrivatePhoneCall(services.chats?.get(chatId)?.settings)) return '"Private phone call"';
  return saidTitle(roomMaker(services, chatId), title);
}

/** The question a person answered on a plugin's to-do, as the plugin's words; undefined when the task `taskId` is no plugin's. */
export function pluginAsk(services: Tasks, taskId: string | undefined, asked: string): string | undefined {
  const maker = taskId && roomMaker(services, taskId);
  return maker ? saidTitle(maker, asked, 120) : undefined;
}

/** The parts of a status line that carry a title, a done-when or why it waits (tasks/lifecycle.ts, owners.ts, depends.ts). */
const WORDS = /(?:^| · )(?:Part|Title|Done when|Waiting|Reopened|Open again|Open again with its quest|Ready|Paused|Resumed): /;

/** A line that says what came out: behind these signs stands whatever its author wrote, also a word that is the task's title. */
const CAME_OUT = /^(?:New result · |Round done: )/;

/** The plugin whose words the status line `text` about `task` can hold. A line that says what came out keeps the plugin
 *  in its details when the result or the title in front is a plugin's (thread.ts, lifecycle.ts); statusText asks there first. */
function makerIn(services: Tasks, task: Task, text: string, type?: string): string | undefined {
  if (type === 'task_done' || CAME_OUT.test(text)) return undefined;
  const holds = (item: Task | undefined) => !!item?.title && text.includes(excerpt(item.title, 60).replace(/…$/, ''));
  if (isPluginAuthor(task.createdBy) && (WORDS.test(text) || holds(task))) return task.createdBy;
  const others = [ // a line about one task that names another by its title
    ...(text.includes('Moved to quest "') ? [task.parentId] : []),
    ...(text.includes('After: ') ? [...(task.waitingOn?.ids ?? []), ...(task.dependsOn ?? [])] : []),
  ];
  return others.map((id) => taskOf(services, id)).find((other) => isPluginAuthor(other?.createdBy))?.createdBy;
}

/** A status line on one line, as an agent reads it. */
export function statusText(services: Tasks, message: Pick<Message, 'authorId' | 'body' | 'meta'>): string {
  const text = message.meta.status?.text ?? message.body;
  const details = message.meta.status?.details;
  const task = details?.quote ? undefined : taskOf(services, details?.taskId); // a quoted line of a person is that person's
  const said = [message.authorId, details?.plugin].find((id): id is string => typeof id === 'string' && isPluginAuthor(id));
  const by = said ?? (task && makerIn(services, task, text, message.meta.status?.type));
  return by ? `[holds words of the plugin "${externalName(by)}"] "${lineOf(by, text, 300)}"` : excerpt(text, 300);
}
