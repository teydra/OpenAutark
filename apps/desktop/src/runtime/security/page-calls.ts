// What a page of <data>/pages and a dashboard of <data>/plugins have of Autark (25.12.2026): the calls they may make, the
// events they may hear, and how they see a row. Both read and show; what is said, written, answered or decided here comes
// from the person or an agent, under their own name. So this is a list of what a page has, not of what it lacks: a method or
// an event added later is not on it until someone puts it here.
// Before a name goes on a list, three things hold: it changes nothing, it starts no model, and what a page sees of its answer
// holds no secret value, no session token, no code and no link that lets someone in. A chat's and an appointment's row carry
// such links (a meeting's), so of these a page has the fields named here and no other.
// Owns: these lists, the refusal's words and the page's view of a row. Never: who is a page (rpc/page-client.ts) or the
// check itself (rpc-guard.ts for calls, rpc/server.ts for events and answers).

import type { EventName } from '../../shared/api/events.ts';
import type { MethodName } from '../../shared/api/methods.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { COMPANY_CALENDAR, type CalendarEvent, type CalendarList } from '../../shared/model/calendar.ts';
import type { ConversationSummary } from '../../shared/model/chat.ts';

/** The calls a page may make. Each only reads, except for the page's own topics (events.*). */
export const PAGES_MAY: ReadonlySet<string> = new Set<MethodName>([
  'rpc.methods', 'session.info', 'system.info', 'theme.get', 'events.subscribe', 'events.unsubscribe',
  'pages.list', 'work.state',
  'agents.list', 'agents.get', 'agents.activity', 'agents.runs', 'spaces.list', 'people.list',
  'tasks.list', 'tasks.get', 'todos.list', 'calendar.list',
  'chats.list', 'messages.list', 'chats.search', 'chats.threadNews',
  'files.get', 'files.read', 'files.piece', 'media.list', 'media.thumb',
  'knowledge.list', 'skills.list', 'modes.list', 'models.list', 'usage.list',
]);

/** The events a page may hear, on the topics it asked for. */
export const PAGES_HEAR: ReadonlySet<EventName> = new Set<EventName>([
  'conversation.upserted', 'conversation.removed', 'message.created', 'message.updated', 'message.removed',
  'task.upserted', 'task.removed', 'calendar.upserted', 'calendar.removed',
  'agent.upserted', 'agent.removed', 'agent.activity', 'run.upserted', 'space.upserted', 'person.upserted', 'person.removed',
  'knowledge.upserted', 'knowledge.removed', 'skills.changed', 'modes.changed', 'media.upserted',
  'usage.updated', 'models.updated', 'work.state', 'theme.updated', 'pages.updated',
]);

/** Whether a page hears this event: one of the list, and of the calendar the rows calendar.list answers it, the person's own and the company's. */
export function pageHears(event: EventName, data: unknown): boolean {
  if (!PAGES_HEAR.has(event)) return false;
  if (event !== 'calendar.upserted' && event !== 'calendar.removed') return true;
  const { ownerId } = data as { ownerId?: string };
  return ownerId === HUMAN_ID || ownerId === COMPANY_CALENDAR;
}

/** The refusal of a page's call, for whoever writes the page. */
export function pageRefusal(method: string): string {
  return `${method} is not one of the calls a page has: rpc.methods marks those with "page". wf.openChat, wf.openTask and wf.open lead to the place in Autark where the person does the rest.`;
}

/** What a page has of a chat: no `settings` (its meeting's links) and no draft. */
const CHAT = [
  'id', 'title', 'displayTitle', 'titleNamed', 'spaceId', 'createdBy', 'pinned', 'lastMessageAt', 'lastSeq', 'createdAt', 'updatedAt', 'archivedAt',
  'members', 'unread', 'importantUnread', 'last', 'task', 'openTasks',
] as const satisfies ReadonlyArray<keyof ConversationSummary>;

/** What a page has of an appointment: no `meeting` and no `notes` (where the links to join stand). */
const APPOINTMENT = [
  'id', 'ownerId', 'kind', 'taskId', 'title', 'startAt', 'endAt', 'allDay', 'tz', 'sourceId', 'setBy', 'state', 'readOnly', 'createdAt', 'updatedAt',
] as const satisfies ReadonlyArray<keyof CalendarEvent>;

/** These fields of a row, where it has them. */
function only<T extends object>(row: T, fields: ReadonlyArray<keyof T>): Partial<T> {
  const seen: Partial<T> = {};
  for (const field of fields) if (row[field] !== undefined) seen[field] = forPage(row[field]);
  return seen;
}

/** The answers and events whose rows a page has by their named fields. */
const VIEWS: Partial<Record<string, (value: never) => unknown>> = {
  'chats.list': (rows: ConversationSummary[]) => rows.map((row) => only(row, CHAT)),
  'conversation.upserted': (row: ConversationSummary) => only(row, CHAT),
  'calendar.list': ({ events, tasks, tz, staleSources }: CalendarList) => ({ events: events.map((row) => only(row, APPOINTMENT)), tasks: forPage(tasks), tz, staleSources }),
  'calendar.upserted': (row: CalendarEvent) => only(row, APPOINTMENT),
};

/** The answer of a method, or the row of an event, as a page sees it. */
export function pageView(name: string, value: unknown): unknown {
  const view = Object.hasOwn(VIEWS, name) ? VIEWS[name] : undefined;
  return view && value ? view(value as never) : forPage(value);
}

/**
 * A row as a page sees it: a task that waits for a call from another program (ledger.watch.on.hook, shared/model/tasks.ts)
 * says that it does, without the token in that address. The row itself stays as it is; one with nothing to take out comes back unchanged.
 */
export function forPage<T>(value: T): T {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    const seen = value.map((item: unknown) => forPage(item));
    return seen.some((item, at) => item !== value[at]) ? seen as T : value;
  }
  let copy: Record<string, unknown> | undefined;
  for (const [key, held] of Object.entries(value)) {
    const seen: unknown = key === 'hook' && typeof held === 'string' ? '' : forPage(held);
    if (seen !== held) (copy ??= { ...value } as Record<string, unknown>)[key] = seen;
  }
  return (copy ?? value) as T;
}
