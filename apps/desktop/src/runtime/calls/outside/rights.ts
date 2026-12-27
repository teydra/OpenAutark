// Gap b2 G6 (owner 20.12.2026): per meeting link, which agents may join it. A meeting's settings hold its outside link
// and, when the person narrowed it, the agents allowed there (settings.outsideAgents; absent = every agent of the meeting).
// An invite-only meeting's link is closed to every agent who is not in it.
// Owns: that rule and finding the meeting that closes a link to an agent. Never: the seat (seats.ts).

import type { ConversationSettings } from '../../../shared/model/chat.ts';
import { isMeeting, isRestricted } from '../../../shared/model/meeting.ts';
import { outsideLinkOf } from '../../../shared/model/meeting-addresses.ts';
import { meetingLink } from '../../../shared/model/outside-meeting.ts';

/** May this agent join the outside link of a meeting with these settings? */
export function mayJoinOutside(settings: Pick<ConversationSettings, 'outsideAgents'> | undefined, agentId: string): boolean {
  return !settings?.outsideAgents || settings.outsideAgents.includes(agentId);
}

/** The url a stored or named link opens, the same for both (null: no meeting link). */
export const meetingUrlOf = (link: string): string | null => meetingLink(outsideLinkOf(link) ?? link)?.url ?? null;

/** A meeting as closedBy reads it. */
export interface OutsideChat { id: string; title?: string; settings?: ConversationSettings; members?: readonly { memberId: string; leftAt?: number }[] }

/** An invite-only meeting this agent is not in: not even its name is for them. */
export const uninvited = (chat: OutsideChat, agentId: string): boolean =>
  isRestricted(chat.settings ?? {}) && !chat.members?.some((member) => member.memberId === agentId && member.leftAt === undefined);

/** The first meeting whose own link opens this url and whose settings keep this agent out; undefined: it may join. */
export function closedBy<C extends OutsideChat>(chats: readonly C[], url: string, agentId: string): C | undefined {
  return chats.find((chat) => {
    const link = isMeeting(chat.settings ?? {}) ? chat.settings?.outsideLink : undefined;
    return !!link && meetingUrlOf(link) === url && (uninvited(chat, agentId) || !mayJoinOutside(chat.settings, agentId));
  });
}
