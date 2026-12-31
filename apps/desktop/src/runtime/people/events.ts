// Which pushed events reach a person's device (F-52), called by the RPC server (rpc/server.ts forward) for
// every event and connection of scope kind 'person': topics 'chats' (their chats' list rows; a chat they left
// becomes 'conversation.removed', ids only), 'chat:<id>' (messages of a chat they belong to, from their visible
// time on), 'tasks' (tasks they may read, their own and the company's calendar) and 'org' (the agents they see as colleagues, the people directory,
// activity of those agents, their spaces) – each payload seen from the person's perspective (perspective.ts).
// 18.11.2026: from 'system' only tabs.changed, as the tabs shared with them (rpc-pane.ts sharedPane; 21.11.2026 with their
// own space 'person:<id>' as their global pane) – and for a CEO agentCore.changed (an agent id: its page reads SYSTEM.md again).
// 24.12.2026: and their own settings view (perspective.ts personSettings: the company's name and logo, their name and
// picture) as settings.updated the moment it changed (OwnSettings) – never the owner's settings, nor that those moved.
// Also the rights key of a person's connection
// (personRights): changed rights close it (rpc/server.ts).
// F13: a CEO's device hears every company chat it reads (access.ts chatAccess) and their tasks (readsTask), and gets
// agents and people whole (perspective.ts – no agent carries its SYSTEM.md); their
// role is part of the rights key.
// The owner sees everything (nothing here filters the owner's events).
// Owns: the person's topic/event filter, payload projection and rights key. Never: method permissions.

import type { EventName } from '../../shared/api/events.ts';
import { COMPANY_CALENDAR } from '../../shared/model/calendar.ts';
import type { ClientScope, Topic } from '../../shared/api/protocol.ts';
import type { ConversationSummary, Message } from '../../shared/model/chat.ts';
import type { Agent, Space } from '../../shared/model/org.ts';
import type { Person } from '../../shared/model/people.ts';
import type { AgentActivity } from '../../shared/model/runs.ts';
import type { TaskView } from '../../shared/model/tasks.ts';
import type { RuntimeServices } from '../contracts.ts';
import { heardPrivateCall } from '../knowledge/acl.ts';
import { roomForPerson, chatAccess, chatIdsOf, companyChat, isCeo, maySeeSpace, personUnreadCounts, readsTask, visibleAgents } from './access.ts';
import { personSettings, viewAgent, viewMessage, viewPerson, viewSummary, viewTaskFor } from './perspective.ts';
import { sharedPane } from './rpc-pane.ts';
import type { PaneTabs } from '../../shared/api/methods-tabs.ts';
import type { SplitGroupView } from '../../shared/model/splits.ts';
import type { SplitService } from '../contracts/splits.ts';

type PersonScope = Extract<ClientScope, { kind: 'person' }>;
type Services = Pick<RuntimeServices, 'db' | 'chats'> & Partial<Pick<RuntimeServices, 'people' | 'org' | 'runs' | 'splits' | 'settings'>>;
/** What judging a split's run or live work needs: the chats and (B-057) the split service. */
type ChatsAndSplits = Pick<Services, 'chats' | 'splits'>;
/** An event frame to send instead of the original one. */
export interface Replacement { event: EventName; data: unknown }

const CHAT_EVENTS: ReadonlySet<string> = new Set(['message.created', 'message.updated', 'message.removed', 'messages.oldRemoved', 'notes.updated']); // notes.updated (wave 3): the chat's shared notes moved on – ids and numbers only
const ORG_EVENTS: ReadonlySet<string> = new Set(['agent.upserted', 'agent.removed', 'agent.activity', 'space.upserted', 'person.upserted', 'person.removed']); // F14: person.removed – ids only

/**
 * The rights a person's open app was loaded with (their scopes: spaces, starting chats, tasks for agents –
 * session.info's methods, their agents and spaces depend on them). When the owner changes them,
 * rpc/server.ts closes that person's connections so the app reconnects at once and reloads all of it –
 * no waiting for the next connect. Other changes (name, title, manager) reach the app as person.upserted.
 */
export function personRights(person: Pick<Person, 'scopes' | 'role'> | undefined): string {
  if (!person) return '';
  const { spaces, startChats, assignAgents } = person.scopes;
  return JSON.stringify([spaces === 'all' ? 'all' : [...spaces].sort(), startChats, assignAgents, person.role === 'ceo']);
}

/** How the person reads the chat `id` (access.ts chatAccess); undefined when they do not or it is gone. */
function access(s: Services, personId: string, id: string) {
  const chat = s.chats.get(id);
  return chat ? chatAccess(s.db, personId, chat) : undefined;
}

/** May a person's device hold a subscription to `topic`? ('chat:<id>' only for a chat they read.) */
export function personMaySubscribe(s: Services, scope: PersonScope, topic: Topic): boolean {
  if (topic === 'chats' || topic === 'tasks' || topic === 'org' || topic === 'system') return true; // system: tabs.changed and their own settings view
  const match = /^chat:(.+)$/.exec(topic);
  return Boolean(match && access(s, scope.personId, match[1]));
}

const personOf = (s: Services, personId: string): Person | undefined => s.people?.repo.get(personId);

/** May a person's device receive `event` (on `topic`)? */
export function personMayReceive(s: Services, scope: PersonScope, topic: Topic, event: EventName, data: unknown): boolean {
  const self = scope.personId;
  if (topic === 'chats') {
    if (event === 'conversation.removed') return true; // ids only
    if (event !== 'conversation.upserted') return false;
    return chatAccess(s.db, self, data as ConversationSummary) !== undefined;
  }
  if (topic.startsWith('chat:')) {
    if (!CHAT_EVENTS.has(event)) return false;
    const reads = access(s, self, topic.slice(5));
    if (!reads) return false;
    if (event === 'message.created' || event === 'message.updated') return (data as Message).createdAt >= reads.from;
    return true;
  }
  if (topic === 'tasks') {
    if (event === 'task.removed') return true; // ids only
    if (event === 'calendar.upserted' || event === 'calendar.removed') { // their own calendar and the company's, nobody else's
      const { ownerId } = data as { ownerId: string };
      return ownerId === self || ownerId === COMPANY_CALENDAR;
    }
    if (event !== 'task.upserted') return false;
    return readsTask(s.db, self, data as TaskView);
  }
  // A CEO's agent page reads SYSTEM.md again when it changed (agents.instructions – the agent itself no longer brings it).
  if (topic === 'system') return event === 'tabs.changed' || event === 'guests.asks' || (event === 'agentCore.changed' && isCeo(s.db, self));
  if (topic === 'org') {
    if (!ORG_EVENTS.has(event)) return false;
    if (event !== 'agent.upserted' && event !== 'space.upserted') return true; // ids only, the directory, activity (filtered in personView)
    const person = personOf(s, self);
    if (!person) return false;
    return event === 'space.upserted' ? maySeeSpace(person, (data as Space).id) : visibleAgents(s.db, person)(data as Agent);
  }
  return false;
}

type Listener = { scope: ClientScope; topics: ReadonlySet<Topic> };
/** What each open connection of a person last heard of their settings view. */
const heard = new WeakMap<object, string>();

/**
 * A person's open app shows the company's name and logo and their own name and picture from their settings view. When
 * that view is another one than this connection last heard, it gets the new one – so the owner's other settings tell a
 * member nothing, not even that something moved: also their time zone, which is in the view, is no news of its own. The
 * first look (as the connection opens) only remembers; one that does not listen to 'system' yet hears it as soon as it does.
 */
function ownSettingsNews(s: Services, client: Listener): Replacement | undefined {
  const person = client.scope.kind === 'person' ? personOf(s, client.scope.personId) : undefined;
  if (!person || !s.settings) return undefined;
  const data = personSettings(s.settings.get(), person);
  const { timezone: _zone, ...shown } = data.profile;
  const now = JSON.stringify(shown);
  const before = heard.get(client);
  if (before === now || (before !== undefined && !client.topics.has('system'))) return undefined;
  heard.set(client, now);
  return before === undefined ? undefined : { event: 'settings.updated', data };
}

/** Tells the connections it is given of their own settings view when it changed (rpc/server.ts). */
export class OwnSettings<C extends Listener> {
  private readonly services: () => Services;
  private readonly send: (client: C, news: Replacement) => void;

  constructor(services: () => Services, send: (client: C, news: Replacement) => void) {
    this.services = services;
    this.send = send;
  }

  look(clients: Iterable<C>): void {
    for (const client of clients) {
      try {
        const news = ownSettingsNews(this.services(), client);
        if (news) this.send(client, news);
      } catch { /* no people here */ }
    }
  }
}

/** A chat a person may no longer see (they left or were removed): its list row becomes 'conversation.removed'. */
export function personRemoval(s: Services, scope: PersonScope, topic: Topic, event: EventName, data: unknown): Replacement | undefined {
  if (topic !== 'chats' || event !== 'conversation.upserted') return undefined;
  const id = (data as ConversationSummary).id;
  if (typeof id !== 'string') return undefined;
  const was = s.db.get('SELECT 1 FROM members WHERE conversation_id = ? AND member_id = ? AND left_at IS NOT NULL', [id, scope.personId]);
  if (!was) return undefined;
  const { chatRef } = data as ConversationSummary;
  return { event: 'conversation.removed', data: { id, ...(chatRef ? { chatRef } : {}) } };
}

/** The payload a person's device receives for an event it may see. */
export function personView(s: Services, scope: PersonScope, event: EventName, data: unknown): unknown {
  const self = scope.personId;
  const nameOf = (id: string) => s.people?.nameOf(id) ?? s.org?.get(id)?.name;
  switch (event) {
    case 'message.created':
    case 'message.updated':
      return viewMessage(self, data as Message, nameOf);
    case 'conversation.upserted': {
      const summary = data as ConversationSummary;
      const reads = chatAccess(s.db, self, summary);
      const from = reads?.from ?? 0;
      return viewSummary(self, roomForPerson(s.db, self, summary), { ...(reads?.member ? personUnreadCounts(s.db, self, summary.id, reads.member.readSeq, from) : { unread: 0 }), from }, nameOf);
    }
    case 'task.upserted':
      return viewTaskFor(s, self, data as TaskView); // B-050 K2: its chat as the person sees it
    case 'agent.upserted':
      return viewAgent(self, data as Agent, isCeo(s.db, self));
    case 'person.upserted':
      return viewPerson(self, data as Person, isCeo(s.db, self));
    case 'tabs.changed':
      return sharedPane(s, self, data as PaneTabs);
    case 'agent.activity':
      return { active: personActivity(s, self, (data as { active?: AgentActivity[] }).active ?? []) };
    default:
      return data;
  }
}

/**
 * Agents' running runs as a person sees them: only agents they see as colleagues; in their chats with the status line
 * and step, its `chats` narrowed to theirs; elsewhere only "working" (no chat, task, note or step). B-057: a split's live
 * work only in their chats (elsewhere it would read as one more turn of the agent).
 */
export function personActivity(s: Services, self: string, active: readonly AgentActivity[]): AgentActivity[] {
  const person = personOf(s, self);
  if (!person) return [];
  const chats = chatIdsOf(s.db, self);
  const ceo = isCeo(s.db, self); // F13: the status lines of every company chat too
  const sees = visibleAgents(s.db, person);
  const theirs = (chat: string | null | undefined): chat is string => Boolean(chat) && (chats.has(chat!) || (ceo && companyChat(s.db, chat!)));
  return active.filter((entry) => sees(s.org?.get(entry.agentId))).flatMap((entry) => {
    const visible = [...new Set([...(entry.chats ?? []), activityChat(s, entry)])].filter(theirs);
    const bare = { agentId: entry.agentId, runId: entry.runId, note: '', startedAt: entry.startedAt };
    // An agent that heard a private call may name it in any step: it only works, also in their chats.
    if (heardPrivateCall(s.db, entry.agentId)) return entry.split ? [] : [{ ...bare, ...(visible.length ? { chats: visible } : {}), ...(entry.conversationId && visible.includes(entry.conversationId) ? { conversationId: entry.conversationId } : {}) }];
    const glances = entry.glances?.filter((glance) => visible.includes(glance.chatId)); // a progress line was written from the lines of its own chat
    if (visible.length) return [{ ...entry, chats: visible, ...(entry.glances ? { glances } : {}), ...(entry.conversationId && !visible.includes(entry.conversationId) ? { conversationId: undefined } : {}) }];
    return entry.split ? [] : [bare];
  });
}

/** B-057: where a split worked – its group's parent run and that turn's chat and task (set when the group was made). */
export interface SplitPlace { parentRunId: string; conversationId?: string; taskId?: string }
const PLACES_MAX = 2_000;
/** Places per split service (they never change, and run items stream – one splits.get per split, not per event). */
const places = new WeakMap<SplitService, Map<string, SplitPlace>>();

/** Where split `splitId` worked; undefined when it is unknown or no split service runs (callers then hide it). */
export function splitPlace(s: Pick<Services, 'splits'>, splitId: string): SplitPlace | undefined {
  const service = s.splits;
  if (!service) return undefined;
  let known = places.get(service);
  if (!known) { known = new Map(); places.set(service, known); }
  const cached = known.get(splitId);
  if (cached) return cached;
  let group: SplitGroupView | undefined;
  try { group = service.get(splitId)?.group; } catch { group = undefined; }
  if (!group) return undefined;
  const place: SplitPlace = { parentRunId: group.parentRunId, ...(group.conversationId ? { conversationId: group.conversationId } : {}), ...(group.taskId ? { taskId: group.taskId } : {}) };
  if (known.size >= PLACES_MAX) known.delete(known.keys().next().value as string);
  known.set(splitId, place);
  return place;
}

/** The chat a split's group was split in (undefined: none; null: the split is unknown). */
function splitChat(s: ChatsAndSplits, splitId: string): string | undefined | null {
  const place = splitPlace(s, splitId);
  return place ? place.conversationId : null;
}

/** The chat a live entry works in – a split's entry carries its group's chat, else it is looked up (null: unknown). */
function activityChat(s: ChatsAndSplits, entry: AgentActivity): string | undefined | null {
  return entry.conversationId || !entry.split ? entry.conversationId : splitChat(s, entry.split.id);
}
