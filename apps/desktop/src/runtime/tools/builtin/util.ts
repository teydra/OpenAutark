// Shared helpers for the built-in tools: typed definition, time parsing, chat and message resolution, member names
// (B-050 K3: the owner, people of the organisation (per_…) and agents alike), the check of a member id and the
// title a chat has for the agent (B-050 K2). B-054 (owner 29.10.2026: tasks and to-dos belong to no chat):
// resolveChat is for real chat tools (a chat is required); chatIfAny is for tools whose work needs no chat
// (tasks, to-dos, routines) – it hands the work over in the run's chat only when the agent is in it, else in none;
// never out of a bounded chat (people's) the agent is not in (refused, F-52), never into an inert To-do/Inbox chat.
// Owns: small pure helpers used by several tool files.
// Never: performs side effects of its own (beyond reading services).

import { isLinkedDeviceCall } from '../../../shared/text/chat-names.ts';
import { heardPrivateCall } from '../../knowledge/acl.ts';
import type { ToolContext, ToolDef } from '../types.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import type { Conversation, Member, Message } from '../../../shared/model/chat.ts';
import { titleCeo } from '../../context/ceo-lines.ts';
import { findMessage, parseMessageRef } from '../../context/message-ref.ts';
import { displayTitle } from '../../../shared/text/chat-names.ts';
import { findTimes, isRealIso, stripTime, wallTime, withinCalendar } from '../../../shared/text/when.ts';
import { externalMemberLabel } from '../../../shared/model/external-contacts.ts';
import { isPersonId } from '../../../shared/model/people.ts';
import { activePerson } from '../../people/repo.ts';
import { ownChats } from '../../chat/own-pair.ts';
import { memberName } from '../../chat/titles.ts';
import '../../contracts/people.ts';

/**
 * B-057 S15: the chat a call READS in – its own, else (a split's call, which has no chat) its parent's. A split reads what
 * its main self may read there: the F-52 reach, the readers' audience of notes and references, the owner-only calendar.
 * Posting and placing work keep ctx.conversationId (a split has none).
 */
export const readChat = (ctx: Pick<ToolContext, 'conversationId' | 'split'>): string | undefined => ctx.conversationId ?? ctx.split?.parentConversationId;

/** Files a tool stores belong to the chat the turn is working in. A split can already name
 * its own chat before it stays there; the name alone does not make the agent a member. */
export function workChat(ctx: ToolContext): string | undefined {
  if (ctx.conversationId) return ctx.conversationId;
  const chat = ctx.split?.chat;
  return chat && ownChats(ctx.services)?.several && isMember(ctx, chat) ? chat : readChat(ctx);
}

/** Typed tool definition (args typed per tool, stored as the generic ToolDef). */
export function defineTool<A>(def: ToolDef<A>): ToolDef {
  return def as unknown as ToolDef;
}

/** Reversible internal action (messages in own chats, tasks, memory). */
export const internal = (summary: string, resource?: string) => ({ summary, resource, reversible: true, external: false });

const DURATION = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i;
const RELATIVE = /^(?:in\s+)?\+?(\d+(?:\.\d+)?)\s*(s|sec|seconds?|m|min|minutes?|h|hours?|d|days?|w|weeks?)$/i;
/** An ISO date or datetime without a zone: a wall time in the zone. */
const ISO_WALL = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3})\d*)?)?)?$/i;
/** A written time with its own zone (ISO "…Z" / "…+02:00", "… GMT"): read as written. */
const ZONED = /\d{4}.*(?:\dz|\bgmt|\butc|\d[+-]\d{2}:?\d{2})$/i;
/** The date and clock an ISO stamp starts with. */
const ISO_PARTS = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/i;

/**
 * A point in time as WHEN_PROPERTY says: epoch ms; an ISO time (with a zone as written; without one a wall time in `zone`,
 * this process's zone when none is given; a bare date is its 00:00); an ISO duration ("PT2H" = from now); a short relative
 * form ("+24h", "in 30m", "40s", "2d"); or words that are exactly one time phrase of the app's one finder (shared/text/when.ts:
 * "tomorrow 9:00", "Fr 15 Uhr", "am 24.12."). Anything else – two phrases, words left over – is undefined.
 */
export function parseWhen(value: unknown, now: number, zone?: string): number | undefined {
  const at = readWhen(value, now, zone);
  return at !== undefined && withinCalendar(at) ? at : undefined; // a time beyond the calendar is no time
}

function readWhen(value: unknown, now: number, zone?: string): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const text = value.trim();
  const duration = DURATION.exec(text);
  if (duration && text.length > 1 && text.toUpperCase() !== 'PT') {
    const [, d, h, m, s] = duration;
    const ms = ((Number(d ?? 0) * 24 + Number(h ?? 0)) * 60 + Number(m ?? 0)) * 60_000 + Number(s ?? 0) * 1000;
    return ms > 0 ? now + ms : undefined;
  }
  const relative = RELATIVE.exec(text);
  if (relative) {
    const amount = Number(relative[1]);
    const unit = relative[2][0].toLowerCase();
    const factor = unit === 's' ? 1000 : unit === 'm' ? 60_000 : unit === 'h' ? 3_600_000 : unit === 'd' ? 86_400_000 : 604_800_000;
    return now + amount * factor;
  }
  const wall = ISO_WALL.exec(text);
  if (wall) {
    const [, y, mo, d, h = '0', mi = '0', s = '0', ms = '0'] = wall;
    if (!isRealIso(y, mo, d, h, mi, s)) return undefined;
    return wallTime(`${y}-${mo}-${d}`, Number(h) * 60 + Number(mi), zone) + Number(s) * 1000 + Number(ms.padEnd(3, '0'));
  }
  if (ZONED.test(text)) {
    const iso = ISO_PARTS.exec(text); // an ISO stamp's date and clock are checked before its zone is read (Date.parse rolls 02-29 over to 03-01)
    if (iso && !isRealIso(iso[1], iso[2], iso[3], iso[4], iso[5], iso[6])) return undefined;
    const parsed = Date.parse(text);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  const found = findTimes(text, now, zone);
  return found.length === 1 && !stripTime(text, found[0]) ? found[0].at : undefined;
}

/** The chat a tool acts on: explicit id, else the run's chat. Checks the agent is a member. An archived
 *  chat counts like any other (C2: archive only hides it from the person's list). */
export function resolveChat(ctx: ToolContext, chatId: string | undefined): string {
  const id = chatId || ctx.conversationId;
  if (!id) throw new WorkforceError('bad_request', NO_CHAT_TEXT);
  const conversation = ctx.services.chats.get(id);
  if (!conversation) throw new WorkforceError('not_found', `Chat ${id} not found.`);
  if (!isMember(ctx, id)) {
    // B-080 (live: a line meant for a colleague went to the wrong chat first): the refusal names the way that reaches them.
    throw new WorkforceError('forbidden', `I am not a member of chat ${id}. I reach its members in my 1:1 with each of them (chat.open).`);
  }
  return id;
}

/** The message a call names (types.ts SEQ_PROPERTY): "1.1.2 #232", its number alone in `chat` (default the run's), or an id
 *  from before, read silently. Only in a chat of mine (resolveChat refuses another); undefined when there is no such message. */
export function namedMessage(ctx: ToolContext, given: number | string, chat?: string): Message | undefined {
  const ref = parseMessageRef(given);
  const message = findMessage(ctx.services.chats, given, ref && !ref.chat ? resolveChat(ctx, chat) : undefined);
  if (message) resolveChat(ctx, message.conversationId);
  return message;
}

/** resolveChat's error for a run in no chat (B-054): what to do instead – chat tools need a chat, work does not. */
const NO_CHAT_TEXT = 'This run is in no chat. I name the chat for a chat tool. To write to someone, I address my 1:1 with them (chat.open finds or opens it). Tasks and to-dos need no chat.';

/**
 * B-054: the chat a task, to-do or routine is started from, if any – a task's origin (rebuild tasks P2: it never enters
 * that chat), a routine's chat. An explicit chatId goes through resolveChat (it must exist, the agent must be a member);
 * otherwise the run's chat when the agent is a current member there; otherwise undefined.
 */
export function chatIfAny(ctx: ToolContext, chatId: string | undefined): string | undefined {
  if (chatId) return resolveChat(ctx, chatId);
  const id = ctx.conversationId;
  if (!id) return undefined;
  const chat = ctx.services.chats.get(id);
  // The inert To-do / Inbox chats of older builds (B-054 migration 82) hand nothing over any more.
  const system = chat?.settings?.system;
  if (!chat || (system !== undefined && STAND_INS.has(system))) return undefined;
  if (isMember(ctx, id)) return id;
  return undefined;
}

/** Is this turn a linked-device call's (or a part of one)? By the turn's own chat, so it holds after the agent was taken out;
 * a chat that is gone counts for an agent that ever heard one. */
export function inPrivateCall(ctx: ToolContext): boolean {
  return [ctx.conversationId, ctx.split?.parentConversationId].some((id) => {
    if (!id) return false;
    const chat = ctx.services.chats.get(id);
    return chat ? isLinkedDeviceCall(chat.settings) : heardPrivateCall(ctx.services.db, ctx.agent.id);
  });
}

const STAND_INS: ReadonlySet<string> = new Set(['todo', 'inbox']);

export function isMember(ctx: ToolContext, conversationId: string, memberId: string = ctx.agent.id): boolean {
  return ctx.services.chats.members(conversationId).some((member) => member.memberId === memberId && !member.leftAt);
}

/** Display name for an author id; an 'ext:' member reads "(external contact)", a person by name (F-52). */
export function authorName(ctx: ToolContext, id: string): string {
  if (id === HUMAN_ID) return ctx.services.settings.get().profile.name || 'Human';
  if (id === 'system') return 'System';
  const external = externalMemberLabel(id);
  if (external) return external;
  if (isPersonId(id)) return ctx.services.people?.nameOf(id) ?? id;
  return ctx.services.org.get(id)?.name ?? id;
}

/** The chat's title as this agent sees it (shared/text/chat-names.ts displayTitle with the runtime's member names, chat/titles.ts: a two-member room is named after the other member). */
export function viewTitle(ctx: ToolContext, chat: Conversation, members: readonly Member[]): string {
  const ceo = titleCeo(ctx, chat, members);
  return displayTitle(chat, members.filter((member) => !member.leftAt), ctx.agent.id, (id) => id === HUMAN_ID && ceo ? ceo.name : memberName(ctx.services, id));
}

/** The member ids a chat tool names in `members`, trimmed, once each. */
export function memberIds(args: { members?: string[] }): string[] {
  return [...new Set((args.members ?? []).map((id) => id.trim()).filter(Boolean))];
}

/** Why `id` cannot be a chat member an agent adds (B-050 K3: an agent, 'human' or a person of the organisation); undefined when it can. */
export function memberRefusal(ctx: ToolContext, id: string): string | undefined {
  if (id === HUMAN_ID) return undefined;
  if (isPersonId(id)) return activePerson(ctx.services.db, id) ? undefined : `${id} is not a person of the organisation (any more).`;
  return ctx.services.org.get(id) ? undefined : `Unknown agent ${id}.`;
}

export function clip(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

export function iso(ms: number | undefined): string | undefined {
  return ms === undefined ? undefined : new Date(ms).toISOString();
}
