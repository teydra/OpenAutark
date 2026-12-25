// What a page of <data>/pages has of Autark (25.12.2026): the calls it may make, the events it may hear, and how it sees a
// row. A page reads and shows; what is said, written, answered or decided here comes from the person or an agent, under their
// own name. So this is a list of what a page has, not of what it lacks: a method or an event added later is not on it until
// someone puts it here.
// Before a name goes on a list, three things hold: it changes nothing, it starts no model, and what it answers holds no
// secret value, no session token, no code and no link that lets someone in (a chat's and an appointment's meeting link are
// such links, so chats.list, chats.get, calendar.list and their events are not here).
// Owns: these lists, the refusal's words and the page's view of a row. Never: who is a page (rpc/page-client.ts) or the
// check itself (rpc-guard.ts for calls, rpc/server.ts for events and answers).

import type { EventName } from '../../shared/api/events.ts';
import type { MethodName } from '../../shared/api/methods.ts';

/** The calls a page may make. Each only reads, except for the page's own topics (events.*). */
export const PAGES_MAY: ReadonlySet<string> = new Set<MethodName>([
  'rpc.methods', 'session.info', 'system.info', 'theme.get', 'events.subscribe', 'events.unsubscribe',
  'pages.list', 'work.state',
  'agents.list', 'agents.get', 'agents.activity', 'agents.runs', 'spaces.list', 'people.list',
  'tasks.list', 'tasks.get', 'todos.list',
  'messages.list', 'chats.search', 'chats.threadNews',
  'files.get', 'files.read', 'files.piece', 'media.list', 'media.thumb',
  'knowledge.list', 'skills.list', 'modes.list', 'models.list', 'usage.list',
]);

/** The events a page may hear, on the topics it asked for. */
export const PAGES_HEAR: ReadonlySet<EventName> = new Set<EventName>([
  'message.created', 'message.updated', 'message.removed', 'messages.oldRemoved',
  'task.upserted', 'task.removed',
  'agent.upserted', 'agent.removed', 'agent.activity', 'run.upserted', 'space.upserted', 'person.upserted', 'person.removed',
  'knowledge.upserted', 'knowledge.removed', 'skills.changed', 'modes.changed', 'media.upserted',
  'usage.updated', 'models.updated', 'work.state', 'theme.updated', 'pages.updated',
]);

/** The refusal of a page's call, for whoever writes the page. */
export function pageRefusal(method: string): string {
  return `${method} is not one of the calls a page has: rpc.methods marks those with "page". wf.openChat, wf.openTask and wf.open lead to the place in Autark where the person does the rest.`;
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
