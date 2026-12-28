// Who is calling, as one handler body sees it (Einfach-Runde 2, point 22: one handler per method – a person of the
// organisation is data of the call, not a second handler). The checks that differ by kind of caller live here once:
// whether the caller still holds (a person's token and access), which topics it may hear, how many topics one call may
// name, the device a person reads on (`readerDevice`), and – through `actorOf` – who the call acts as, which chat it may read (the
// owner every chat but another CEO's own with an agent and a restricted meeting another CEO holds without them; an agent's own session every chat but a restricted meeting it is no member of – chat/own-pair.ts; a person theirs from their visible time on) and how it sees what comes back (ids projected for a
// person). What a person may call at all stays the registration's statement (rpc/table.ts: `person`).
// Owns: those per-kind checks and projections. Never: decides which methods a kind reaches, or holds a person's data rules
// itself (people/access.ts, people/events.ts, people/perspective.ts decide; this file asks them).

import type { Topic } from '../../shared/api/protocol.ts';
import { TOPICS_PER_CALL } from '../../shared/api/protocol.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import type { Conversation, ConversationSummary, Member, Message } from '../../shared/model/chat.ts';
import type { Person } from '../../shared/model/people.ts';
import { isRestricted } from '../../shared/model/meeting.ts';
import { isPrivatePhoneCall } from '../../shared/text/chat-names.ts';
import { heardPrivateCall } from '../knowledge/acl.ts';
import type { Db } from '../db/database.ts';
import { isHumanActor } from '../../shared/model/people.ts';
import { ownChats, type OwnChats } from '../chat/own-pair.ts';
import type { RuntimeServices } from '../contracts.ts';
import { roomForPerson, chatAccess, personUnreadCounts } from '../people/access.ts';
import { personMaySubscribe } from '../people/events.ts';
import { realId, viewId, viewMember, viewMessage, viewSummary } from '../people/perspective.ts';
import { isOwnCode, showsPerson } from './page-client.ts';
import { maySubscribe } from './scopes.ts';
import { selfId } from '../devices/sync/home.ts';
import type { HandlerContext } from './table.ts';

/** Topics one subscribe call may name: a person's app, everyone else. */
const TOPIC_LIMITS = { person: TOPICS_PER_CALL, other: 64 } as const;

/** How many topics one events.subscribe / unsubscribe call of this caller may name. */
export function topicLimit(ctx: Pick<HandlerContext, 'scope'>): number {
  return ctx.scope.kind === 'person' ? TOPIC_LIMITS.person : TOPIC_LIMITS.other;
}

/** Throws (forbidden) when a person's token or access no longer holds. */
export function stillHere(ctx: Pick<HandlerContext, 'scope' | 'services'>): void {
  if (ctx.scope.kind === 'person') personOf(ctx);
}

/** May this caller hear `topic`? (A subscription it can never use is dropped.) */
export function mayHear(ctx: Pick<HandlerContext, 'scope' | 'services'>, topic: Topic): boolean {
  return ctx.scope.kind === 'person' ? personMaySubscribe(ctx.services, ctx.scope, topic) : maySubscribe(ctx.scope, topic);
}

/**
 * Migration 150: the device a person reads or writes on in this call (a devices row id: their read cursor, and meta.device of the
 * line they send, 2.1.173) – this PC for its own window, the phone's or browser's own for theirs, always the connection's; none for an agent's call, a shell's launch token or a link between my PCs (never a guess).
 */
export function readerDevice(ctx: Pick<HandlerContext, 'scope' | 'services'>): string | undefined {
  const scope = ctx.scope;
  if (scope.kind === 'owner') return scope.person && !scope.agentId && !scope.guest ? selfId(ctx.services.db) || undefined : undefined;
  return scope.kind === 'device' || scope.kind === 'person' ? scope.deviceId || undefined : undefined;
}

/** The person of the organisation calling – their token and access checked now –, else undefined (the owner, his phones, the runtime). */
export function personOf(ctx: Pick<HandlerContext, 'scope' | 'services'>): Person | undefined {
  if (ctx.scope?.kind !== 'person') return undefined;
  const people = ctx.services.people;
  if (!people) throw new WorkforceError('forbidden', 'Only people of the organisation use this.');
  return people.caller(ctx.scope);
}

/** A chat the caller reads: with a person's membership (none for a CEO reading a company chat) and the first time they see. */
export interface ReadChat {
  chat: Conversation;
  member?: { joinedAt: number; readSeq: number };
  from: number;
  /** Another CEO's own chat, which the company's first CEO may read by its id: no list of theirs has it, and they keep no cursor there. */
  readOnly?: true;
}

/** Who a call acts as and what it sees (see the header). */
export interface Actor {
  kind: 'owner' | 'person';
  /** The agent whose own session calls, where it is one: it reads what is private to others as its tools do. */
  agent?: string;
  /** A page or a plugin's own code calls (page-client.ts isOwnCode). */
  code?: true;
  /** The member the call acts as and is stored under: 'human' (the owner, his phones), the person's id. */
  id: string;
  /** The person of the organisation calling (checked), else undefined. */
  person?: Person;
  /** The chat `conversationId` – 'not_found' for one a person does not read (no hint that it exists), */
  reads(conversationId: string): ReadChat;
  /** The same as a question: undefined for a chat this caller does not read (or that is gone). */
  access(conversationId: string): ReadChat | undefined;
  /** Of these list rows, those that belong in this caller's own list (a person's rows are theirs already). */
  listed(chats: ConversationSummary[]): ConversationSummary[];
  /** Throws when the chat is another CEO's own: only they write, stop, file or change something there. */
  mayAct(conversationId: string): void;
  /** The chat is another CEO's own (false for a person of the organisation and for an agent's session). */
  others(conversationId: string | undefined): boolean;
  /** The ids of all those chats, for a list that leaves them out before its limit. */
  theirs(): string[];
  /** A stored chat line, list row or member as this caller sees it. */
  message(message: Message): Message;
  summary(summary: ConversationSummary): ConversationSummary;
  member(member: Member): Member;
  /** An id this caller sent → the stored id (a person's 'human' is themselves, their 'owner' the owner). */
  real(id: string): string;
  /** A stored id → as this caller sees it. */
  view(id: string): string;
}

const same = <T>(value: T): T => value;

/** What agent `agentId` did is kept from this caller: it heard a private call, and the caller is neither it nor the owner themselves. */
export const keptCallWork = (db: Db, who: Pick<Actor, 'agent' | 'person' | 'code'>, agentId: string): boolean =>
  (who.code === true || who.person !== undefined || (who.agent !== undefined && who.agent !== agentId)) && heardPrivateCall(db, agentId);

/** The caller of this call as an Actor; a person's access is checked now (forbidden when it ended). */
export function actorOf(ctx: Pick<HandlerContext, 'scope' | 'services'>): Actor {
  const s = ctx.services;
  const scope = ctx.scope;
  if (scope?.kind === 'person') return personActor(s, personOf(ctx)!);
  // A plugin's code and a page read what the owner sees. Neither writes as him: security/plugin-calls.ts, security/page-calls.ts.
  // Only where the person themselves reads (page-client.ts showsPerson: a page and a plugin's code too): an agent's own session works in the chats of whichever CEO it serves.
  let rule: OwnChats | null | undefined;
  const own = (): OwnChats | null => (rule === undefined ? (rule = (scope && showsPerson(scope) ? ownChats(s) : null) ?? null) : rule);
  // An agent's own session reads a restricted meeting only as its member.
  const agentId = scope?.kind === 'owner' && !showsPerson(scope) && !scope.main && !scope.desktop && scope.agentId && !isHumanActor(scope.agentId) ? scope.agentId : undefined;
  // On an employee's own PC, and before the user list is ready, there is no CEO rule.
  // The local person's invitation still requires an active human row.
  // Asked only when a chat is checked: most calls check none.
  const reader = (): string | undefined => agentId ?? (scope && showsPerson(scope) && !own() ? HUMAN_ID : undefined);
  // A page or a plugin's code reads what the owner sees, but no private phone call.
  const code = !!scope && isOwnCode(scope);
  const call = (chat: Pick<Conversation, 'settings'> | undefined): boolean => code && isPrivatePhoneCall(chat?.settings);
  const callIds = (): string[] => (!code ? [] : s.db.all<{ id: string }>(
    `SELECT id FROM conversations WHERE json_extract(settings, '$.meeting') = 'restricted' AND json_extract(settings, '$.source') IS NOT NULL`).map((row) => row.id));
  const shut = (chat: Pick<Conversation, 'settings'>, members: () => readonly Member[]): boolean =>
    isRestricted(chat.settings) && reader() !== undefined && !members().some((member) => member.memberId === reader() && member.leftAt === undefined);
  let hidden: string[] | undefined;
  const shutIds = (): string[] => hidden ??= (reader() === undefined ? [] : s.db.all<{ id: string }>(
    `SELECT id FROM conversations c WHERE json_extract(c.settings, '$.meeting') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM members m WHERE m.conversation_id = c.id AND m.member_id = ? AND m.left_at IS NULL)`, [reader()!]).map((row) => row.id));
  const whole = (conversationId: string): ReadChat | undefined => {
    const chat = s.chats.get(conversationId);
    if (chat && (call(chat) || shut(chat, () => s.chats.members(conversationId)))) return undefined;
    if (!chat || !own()?.others(chat, s.chats.members(conversationId))) return chat && { chat, from: 0 };
    return own()?.me === HUMAN_ID && !isRestricted(chat.settings) ? { chat, from: 0, readOnly: true } : undefined; // a restricted meeting opens to nobody outside it, by id neither
  };
  const known = new Map<string, boolean>(); // one call asks for many runs of the same few chats
  const others = (id: string | undefined): boolean => {
    if (id && code && call(s.chats.get(id))) return true; // before the member rule: the person is in their own call
    if (id && reader() !== undefined) return shutIds().includes(id);
    if (!id || !own()) return false;
    let theirs = known.get(id);
    if (theirs === undefined) known.set(id, (theirs = own()!.theirs(id)));
    return theirs;
  };
  return {
    ...(agentId === undefined ? {} : { agent: agentId }),
    ...(code ? { code: true as const } : {}),
    kind: 'owner', id: HUMAN_ID, real: same, view: same, member: same, message: same, summary: same, access: whole, others,
    theirs: () => [...(own()?.allTheirs() ?? shutIds()), ...callIds()],
    reads: (conversationId) => whole(conversationId) ?? chatNotFound(conversationId),
    listed: (chats) => (own() ? chats.filter((chat) => !call(chat) && !own()?.others(chat, chat.members)) : chats.filter((chat) => !call(chat) && !shut(chat, () => chat.members))),
    mayAct: (conversationId) => {
      if (!s.chats.get(conversationId)) return; // the call itself says so, in its own words
      if (!whole(conversationId)) chatNotFound(conversationId);
      if (whole(conversationId)?.readOnly) throw new WorkforceError('forbidden', 'This is another CEO\'s own chat. You can read it, but only they can write in it or change it.', { details: { conversationId } });
    },
  };
}

function chatNotFound(conversationId: string): never {
  throw new WorkforceError('not_found', 'Chat not found.', { details: { conversationId } });
}

function personActor(s: RuntimeServices, person: Person): Actor {
  const self = person.id;
  const names = (id: string) => s.people?.nameOf(id) ?? s.org.get(id)?.name; // member lines re-worded for them
  const access = (conversationId: string): ReadChat | undefined => {
    const chat = s.chats.get(conversationId);
    const reads = chat ? chatAccess(s.db, self, chat) : undefined;
    return chat && reads ? { chat, ...(reads.member ? { member: reads.member } : {}), from: reads.from } : undefined;
  };
  return {
    kind: 'person', id: self, person,
    access, reads: (conversationId) => access(conversationId) ?? chatNotFound(conversationId),
    listed: same, others: () => false, theirs: () => [], mayAct: () => {}, // a person's calls check their membership themselves
    real: (id) => realId(self, id),
    view: (id) => viewId(self, id),
    member: (member) => viewMember(self, member),
    message: (message) => viewMessage(self, message, names),
    summary: (summary) => {
      const reads = chatAccess(s.db, self, summary);
      const from = reads?.from ?? 0;
      return viewSummary(self, roomForPerson(s.db, self, summary), { ...(reads?.member ? personUnreadCounts(s.db, self, summary.id, reads.member.readSeq, from) : { unread: 0 }), from }, names);
    },
  };
}
