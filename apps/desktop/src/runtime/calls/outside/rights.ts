// Gap b2 G6 (owner 20.12.2026): per meeting link, which agents may join it. A meeting's settings hold its outside link
// and, when the person narrowed it, the agents allowed there (settings.outsideAgents; absent = every agent of the meeting).
// An invite-only meeting's link is closed to every agent who is not in it.
// Owns: that rule and finding the meeting that closes a link to an agent. Never: the seat (seats.ts).

import type { ConversationSettings } from '../../../shared/model/chat.ts';
import { isMeeting, isRestricted } from '../../../shared/model/meeting.ts';
import { outsideLinkOf } from '../../../shared/model/meeting-addresses.ts';
import { seatLink } from '../../../shared/model/outside-meeting.ts';

/** May this agent join the outside link of a meeting with these settings? */
export function mayJoinOutside(settings: Pick<ConversationSettings, 'outsideAgents'> | undefined, agentId: string): boolean {
  return !settings?.outsideAgents || settings.outsideAgents.includes(agentId);
}

/** The url a stored or named link opens, the same for both (null: no meeting link). */
export const meetingUrlOf = (link: string): string | null => seatLink(outsideLinkOf(link) ?? link)?.url ?? null;

/** The query names that can tell two rooms apart; a language, tracking or key value never does. */
const ROOM_KEY = /^(room|r|id|m|meeting|meetingid|roomid|conf|code|channel)$/i;

/**
 * Do both addresses open the same room? The same room has many spellings, so letter case, percent codes, extra slashes
 * and whatever the asked address adds or leaves out (query, fragment) do not tell them apart. In doubt it is the same
 * room: that only keeps an agent out.
 */
function sameRoom(link: string, url: string): boolean {
  const own = seatLink(outsideLinkOf(link) ?? link);
  if (!own) return false;
  const room = new URL(own.url);
  const asked = URL.parse(url);
  const path = (at: URL): string => {
    let plain = at.pathname;
    try { plain = decodeURIComponent(plain); } catch { /* a stray % stays as written */ }
    return plain.replace(/\/{2,}/g, '/').replace(/\/+$/, '').toLowerCase();
  };
  return !!asked && asked.hostname === room.hostname && path(asked) === path(room)
    && (own.service !== 'web' || [...room.searchParams].every(([key, value]) => !ROOM_KEY.test(key) || (asked.searchParams.get(key) ?? value).toLowerCase() === value.toLowerCase()))
    && (!/^#[!/]/.test(room.hash) || asked.hash.toLowerCase().startsWith(room.hash.toLowerCase())); // a page that routes by fragment
}

/** A meeting as closedBy reads it. */
export interface OutsideChat { id: string; title?: string; settings?: ConversationSettings; members?: readonly { memberId: string; leftAt?: number }[] }

/** An invite-only meeting this agent is not in: not even its name is for them. */
export const uninvited = (chat: OutsideChat, agentId: string): boolean =>
  isRestricted(chat.settings ?? {}) && !chat.members?.some((member) => member.memberId === agentId && member.leftAt === undefined);

/** The first meeting whose own link opens this url and whose settings keep this agent out; undefined: it may join. */
export function closedBy<C extends OutsideChat>(chats: readonly C[], url: string, agentId: string): C | undefined {
  return chats.find((chat) => {
    const link = isMeeting(chat.settings ?? {}) ? chat.settings?.outsideLink : undefined;
    return !!link && sameRoom(link, url) && (uninvited(chat, agentId) || !mayJoinOutside(chat.settings, agentId));
  });
}
