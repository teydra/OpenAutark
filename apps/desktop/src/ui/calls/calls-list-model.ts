// 3.1.91 (owner 07.12.2026 21:13: "auf der Phone Call-Seite alle Calls … Balken … für die Chats. Da kann man draufklicken,
// dann kommt man zum jeweiligen Chat … und daneben kann man auch noch mal anrufen … und dazwischen … Chats, die vielleicht
// nicht in Gruppen waren"; Felix's CALLS-PAGE.md): the Calls page's list as plain data. One entry per chat with calls – its
// newest call decides its words and its place –, in day sections, newest first, a live call on top; a group chat (or a
// task's room) is a bar, a 1:1 a plain row. The words of an entry are the call item's own (call-card-model.ts itemLine:
// "Call ended · 20:52 · 0:48", "Missed call · 19:05"), no second set. The 1:1 chats nobody called yet follow as rows, so
// anyone can be called from here. A missed call counts for the tab's badge until the page was shown on this device.
// Owns: these rules. Never: reads stores, the clock or the DOM (callers pass `now`, the chats and the seen time), renders.

import { callState, personCanJoinCall, type CallRecord, type CallState } from '../../shared/model/call.ts';
import type { RecentCall } from '../../shared/model/call-live.ts';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { isMeeting } from '../../shared/model/meeting.ts';
import { itemLine } from '../chat/call/call-card-model.ts';
import { dayMonth, startOfDay } from '../lib/format.ts';

export type EntryVariant = 'bar' | 'row';

/** The chat facts the list reads (the store's ConversationSummary has them). */
export type ListChat = Pick<ConversationSummary, 'id' | 'members' | 'task' | 'settings' | 'archivedAt'>;

export interface CallEntry {
  conversationId: string;
  variant: EntryVariant;
  /** The chat's calls in the list (the line shows " · 3" from 2 on). */
  count: number;
  /** Its newest call. */
  last: RecentCall;
  state: CallState;
  /** The call item's own words: "Call ended · 20:52 · 0:48", "On call · 20:55 · 1:12", "Missed call · 19:05". */
  line: string;
  /** It says running, but its PC does not answer (chat/call/call-away.ts): no live dot, no device. */
  lost: boolean;
  /** An agent rang (↙); else the person called (↗). */
  incoming: boolean;
  /** A missed call the page was not shown since – its title in bold, counted on the tab. */
  unseen: boolean;
}

export interface CallSection { title: string; entries: CallEntry[] }

const DAY = 86_400_000;
const LONG_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const LIVE: readonly CallState[] = ['running', 'ringing'];

/** The call rings or runs. */
export const isLive = (state: CallState): boolean => LIVE.includes(state);

/** The question for one entry. No number: the list holds the newest calls only, and the older ones of the chat go too. */
export function deleteWords(entry: Pick<CallEntry, 'count' | 'state'>, title: string): { title: string; body: string } {
  const many = entry.count > 1;
  const said = many || entry.state === 'ended'; // nobody spoke in a missed or declined one
  return {
    title: many ? 'Delete the calls of this chat?' : 'Delete this call?',
    body: `${many ? 'They leave' : 'It leaves'} this list on all your devices. The chat “${title}” ${said ? `and what was said in the ${many ? 'calls' : 'call'} stay` : 'stays'}.`,
  };
}

/** A section's title: "Today", "Yesterday", the weekday within the last week ("Monday"), else the date ("28 Nov"). */
export function dayTitle(at: number, now: number): string {
  const days = Math.round((startOfDay(now) - startOfDay(at)) / DAY);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return days < 7 ? LONG_DAYS[new Date(at).getDay()] : dayMonth(at);
}

/**
 * The record facts the item's words read. A PC on 0.3.35 or older sends no ring: its own state word then stands, as a
 * ring that rang out (missed), was declined, or rings on.
 */
export function recordOf(call: RecentCall): Pick<CallRecord, 'startedAt' | 'endedAt' | 'ring'> {
  const ring = call.ring ?? (call.state === 'missed' ? { until: call.startedAt }
    : call.state === 'declined' ? { until: call.startedAt, declined: { at: call.startedAt, name: '' } }
    : call.state === 'ringing' ? { until: Number.MAX_SAFE_INTEGER } : undefined);
  const known = { by: '', why: '' };
  return { startedAt: call.startedAt, ...(call.endedAt !== undefined ? { endedAt: call.endedAt } : {}), ...(ring ? { ring: { ...known, ...ring } } : {}) };
}

/** Bar or row: a 1:1 (the person and one other member) is a row; a group or a task's room is a bar. A chat this device does not hold: by how many agents were in. */
export function variantOf(chat: ListChat | undefined, call?: RecentCall): EntryVariant {
  if (!chat) return (call?.agents.length ?? 0) > 1 ? 'bar' : 'row';
  if (chat.task) return 'bar';
  const others = chat.members.filter((member) => !member.leftAt && member.memberId !== HUMAN_ID);
  return others.length > 1 ? 'bar' : 'row';
}

/** Whether the chat's call is joined directly from its header, with no sheet to choose in: a meeting, or more than one other member. The header cell and the Rooms list share it. */
export function joinsDirectly(chat: ListChat): boolean {
  return isMeeting(chat.settings) || variantOf(chat) === 'bar';
}

/**
 * The page's Meetings: company rooms and restricted meetings (3.1.184: a meeting is a room's call) that the person may
 * come into – the rule of the runtime's door (shared/model/call.ts personCanJoinCall), so an agents-only room and a
 * restricted meeting without the person are not offered.
 */
export function roomList<T extends ListChat>(chats: readonly T[], search: { query: string; title: (chat: T) => string }): T[] {
  const query = search.query.trim().toLowerCase();
  return chats.filter((chat) => !chat.archivedAt && !chat.task && isMeeting(chat.settings)
    && personCanJoinCall(chat, chat.members.some((member) => member.memberId === HUMAN_ID && !member.leftAt))
    && (!query || search.title(chat).toLowerCase().includes(query)));
}

/** Whether a call is a missed one this device has not shown on the Calls page yet. */
function unseenMissed(call: RecentCall, state: CallState, seenAt: number): boolean {
  return state === 'missed' && call.startedAt > seenAt;
}

/**
 * The list: one entry per chat (its newest call), in day sections newest first; a running or ringing call heads Today.
 * `title` names a chat as the person sees it (the search filters by it). `lost`: whether a call's PC does not answer (chat/call/call-away.ts).
 */
export function callSections(calls: readonly RecentCall[], chatOf: (id: string) => ListChat | undefined, now: number, options: { seenAt: number; rooms?: readonly ListChat[]; query?: string; lost?: (callId: string, record: ReturnType<typeof recordOf>) => boolean; title: (id: string, call: RecentCall) => string }): CallSection[] {
  const byChat = new Map<string, RecentCall[]>();
  for (const call of [...calls].sort((a, b) => b.startedAt - a.startedAt)) {
    const list = byChat.get(call.conversationId);
    if (list) list.push(call); else byChat.set(call.conversationId, [call]);
  }
  const query = options.query?.trim().toLowerCase() ?? '';
  const entries: CallEntry[] = [];
  for (const [conversationId, list] of byChat) {
    const last = list[0];
    if (query && !options.title(conversationId, last).toLowerCase().includes(query)) continue;
    const record = recordOf(last);
    const state = callState(record, now);
    if (state === 'running' && options.rooms?.some((room) => room.id === conversationId)) continue; // one Join, on the meeting card
    const lost = isLive(state) && options.lost?.(last.callId, record) === true;
    entries.push({
      conversationId, variant: variantOf(chatOf(conversationId), last), count: list.length, last, state, lost,
      line: itemLine(record, now, lost), incoming: !!record.ring, unseen: list.some((call) => unseenMissed(call, callState(recordOf(call), now), options.seenAt)),
    });
  }
  const live = entries.filter((entry) => isLive(entry.state));
  const rest = entries.filter((entry) => !isLive(entry.state));
  const sections: CallSection[] = [];
  for (const entry of [...live, ...rest]) {
    const title = isLive(entry.state) ? 'Today' : dayTitle(entry.last.startedAt, now);
    const section = sections.at(-1);
    if (section?.title === title) section.entries.push(entry);
    else sections.push({ title, entries: [entry] });
  }
  return sections;
}

/** What stands at an entry's end. */
export type EntryTrail = 'accept' | 'open' | 'join' | 'delete' | 'again' | 'none';

/**
 * Accept while it rings here, Open where this device talks in it, Join while its call is offered (call-notices.ts
 * offeredCalls), while editing delete – so no tap there calls –, else call again. 7.1.10: a row can say running long after
 * its call ended, as only the PC that ran it writes the end; without an offer it can still be called again.
 */
export function entryTrail(state: CallState, at: { rings: boolean; here: boolean; offered: boolean; editing: boolean; deletable: boolean }): EntryTrail {
  if (state === 'ringing' && at.rings) return 'accept';
  if (state === 'running' && at.here) return 'open';
  if (state === 'running' && at.offered) return 'join';
  if (at.editing) return at.deletable ? 'delete' : 'none';
  return 'again';
}

/** The person's 1:1s and groups with no call in the list – rows to call from (meetings, archived and system chats and task rooms stay out). */
export function notCalledYet<T extends ListChat>(chats: readonly T[], calls: readonly RecentCall[], options: { query?: string; title: (chat: T) => string }): T[] {
  const called = new Set(calls.map((call) => call.conversationId));
  const query = options.query?.trim().toLowerCase() ?? '';
  return chats.filter((chat) => !called.has(chat.id) && !chat.archivedAt && !chat.settings.system && !chat.task && !isMeeting(chat.settings)
    && chat.members.some((member) => !member.leftAt && member.memberId === HUMAN_ID) // the person's own chats, not an agents' one
    && chat.members.some((member) => !member.leftAt && member.memberId !== HUMAN_ID)
    && (!query || options.title(chat).toLowerCase().includes(query)));
}

/** The Calls tab's badge: missed calls this device has not shown on the page yet. */
export function missedCount(calls: readonly RecentCall[], seenAt: number, now: number): number {
  return calls.filter((call) => unseenMissed(call, callState(recordOf(call), now), seenAt)).length;
}
