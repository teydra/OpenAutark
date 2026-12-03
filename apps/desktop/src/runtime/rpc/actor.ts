// Who is calling, as one handler body sees it (Einfach-Runde 2, point 22: one handler per method – a person of the
// organisation and an external agent are data of the call, not a second handler). The checks that differ by kind of caller
// live here once: whether the caller still holds (a person's token and access, a connector's token and membership), which
// topics it may hear, how many topics one call may name, how long a page of a chat's lines is, and – through `actorOf` –
// who the call acts as, which chat it may read (the owner every chat, a person theirs from their visible time on, a
// connector its own), and how it sees what comes back (ids projected for a person, run ids and meta dropped for a
// connector). What a person or a connector may call at all stays the registration's statement (rpc/table.ts: `person`,
// `external`).
// Owns: those per-kind checks and projections. Never: decides which methods a kind reaches, or holds a person's data rules
// itself (people/access.ts, people/events.ts, people/perspective.ts decide; this file asks them).

import type { Topic } from '../../shared/api/protocol.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import type { Conversation, ConversationSummary, Member, Message } from '../../shared/model/chat.ts';
import type { Person } from '../../shared/model/people.ts';
import type { RuntimeServices } from '../contracts.ts';
import { liveToken, tokenSendOnly } from '../bridges/external-agents.ts';
import { chatAccess, personUnreadCounts } from '../people/access.ts';
import { personMaySubscribe } from '../people/events.ts';
import { realId, viewId, viewMember, viewMessage, viewSummary } from '../people/perspective.ts';
import { externalChat, externalMessage, maySubscribe, mayDisplayRingWhy, withoutRingWhy } from './scopes.ts';
import type { HandlerContext } from './table.ts';

/** Topics one subscribe call may name: a person's app, a connector, everyone else. */
const TOPIC_LIMITS = { person: 40, external: 8, other: 64 } as const;

/** How many topics one events.subscribe / unsubscribe call of this caller may name. */
export function topicLimit(ctx: Pick<HandlerContext, 'scope'>): number {
  const kind = ctx.scope.kind;
  return kind === 'person' ? TOPIC_LIMITS.person : kind === 'external' ? TOPIC_LIMITS.external : TOPIC_LIMITS.other;
}

/** A page of a chat's lines (messages.list): a connector reads settled lines only (never a run's live row), at most 100, 50 by default. */
const PAGES = { external: { max: 100, size: 50, settled: true }, other: { max: 200, size: 60, settled: false } } as const;

/** This caller's page rule for messages.list. */
export function pageRule(ctx: Pick<HandlerContext, 'scope'>): { max: number; size: number; settled: boolean } {
  return ctx.scope.kind === 'external' ? PAGES.external : PAGES.other;
}

/**
 * Throws (forbidden) when a person's token or access, or a connector's token or membership, no longer holds – and for an
 * automatic sender's send-only token (wf sender, 01.12.2026): it reaches messages.send only, which checks it its own way
 * (bridges/external-rpc.ts), so every shared handler that asks here refuses it (reason 'send_only').
 */
export function stillHere(ctx: Pick<HandlerContext, 'scope' | 'services'>): void {
  const scope = ctx.scope;
  if (scope.kind === 'person') personOf(ctx);
  else if (scope.kind === 'external') {
    if (!liveToken(ctx.services, scope)) throw new WorkforceError('forbidden', 'This external agent is no longer in the chat.', { details: { reason: 'removed' } });
    if (tokenSendOnly(ctx.services, scope)) throw new WorkforceError('forbidden', 'This automatic sender may only send messages into its chat.', { details: { reason: 'send_only' } });
  }
}

/** May this caller hear `topic`? (A subscription it can never use is dropped.) */
export function mayHear(ctx: Pick<HandlerContext, 'scope' | 'services'>, topic: Topic): boolean {
  return ctx.scope.kind === 'person' ? personMaySubscribe(ctx.services, ctx.scope, topic) : maySubscribe(ctx.scope, topic);
}

/** The person of the organisation calling – their token and access checked now –, else undefined (the owner, his phones, the runtime). */
export function personOf(ctx: Pick<HandlerContext, 'scope' | 'services'>): Person | undefined {
  if (ctx.scope?.kind !== 'person') return undefined;
  const people = ctx.services.people;
  if (!people) throw new WorkforceError('forbidden', 'Only people of the organisation use this.');
  return people.caller(ctx.scope);
}

/** A chat the caller reads: with a person's membership (none for a CEO reading a company chat) and the first time they see. */
export interface ReadChat { chat: Conversation; member?: { joinedAt: number; readSeq: number }; from: number }

/** Who a call acts as and what it sees (see the header). */
export interface Actor {
  kind: 'owner' | 'person' | 'external';
  /** The member the call acts as and is stored under: 'human' (the owner, his phones), the person's id, the connector's member id. */
  id: string;
  /** The person of the organisation calling (checked), else undefined. */
  person?: Person;
  /** The chat `conversationId` – 'not_found' for one a person does not read (no hint that it exists), 'forbidden' for a connector outside its own. */
  reads(conversationId: string): ReadChat;
  /** The same as a question: undefined for a chat this caller does not read (or that is gone). */
  access(conversationId: string): ReadChat | undefined;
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

/** The caller of this call as an Actor; a person's or a connector's access is checked now (forbidden when it ended). */
export function actorOf(ctx: Pick<HandlerContext, 'scope' | 'services'>): Actor {
  const s = ctx.services;
  const scope = ctx.scope;
  if (scope?.kind === 'person') return personActor(s, personOf(ctx)!);
  const whole = (conversationId: string): ReadChat | undefined => { const chat = s.chats.get(conversationId); return chat && { chat, from: 0 }; };
  if (scope?.kind === 'external') {
    stillHere(ctx);
    const own = (conversationId: string) => (conversationId === scope.conversationId ? whole(conversationId) : undefined);
    return {
      kind: 'external', id: scope.memberId, real: same, view: same, member: same, message: externalMessage, summary: externalChat, access: own,
      reads: (conversationId) => {
        if (conversationId !== scope.conversationId) throw new WorkforceError('forbidden', 'External agents can only use their own chat.', { details: { conversationId } });
        return own(conversationId) ?? chatNotFound(conversationId);
      },
    };
  }
  return {
    kind: 'owner', id: HUMAN_ID, real: same, view: same, member: same, summary: same, access: whole,
    message: mayDisplayRingWhy(scope) ? same : withoutRingWhy, // Punkt 7: only the person's own window and phone read a connector's reason
    reads: (conversationId) => whole(conversationId) ?? chatNotFound(conversationId),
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
    real: (id) => realId(self, id),
    view: (id) => viewId(self, id),
    member: (member) => viewMember(self, member),
    message: (message) => viewMessage(self, withoutRingWhy(message), names),
    summary: (summary) => {
      const reads = chatAccess(s.db, self, summary);
      const from = reads?.from ?? 0;
      return viewSummary(self, summary, { ...(reads?.member ? personUnreadCounts(s.db, self, summary.id, reads.member.readSeq, from) : { unread: 0 }), from }, names);
    },
  };
}
