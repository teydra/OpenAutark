// What is a meeting and who it is for: a company room (settings.room, everyone in the company may come in) or a restricted
// meeting (settings.meeting = 'restricted', invited members only). A restricted meeting is stored WITHOUT `room`, so code
// that does not know the mark – an older Autark on another device too – treats it as an ordinary group and lets nobody in
// who is not a member.
// Owns: these rules. Never: opens a door itself (runtime/calls/live/calls-chat.ts).

import type { ConversationSettings, Member } from './chat.ts';
import { HUMAN_ID } from '../ids.ts';

export type MeetingAccess = 'company' | 'restricted';

type Marked = Pick<ConversationSettings, 'room' | 'meeting' | 'ownOf'>;

export const isRestricted = (settings: Pick<ConversationSettings, 'meeting'>): boolean => settings.meeting === 'restricted';

export const isMeeting = (settings: Pick<ConversationSettings, 'room' | 'meeting'>): boolean => settings.room === true || isRestricted(settings);

/** Null for a chat that is no meeting. The restricted mark wins over `room`. */
export function accessOf(settings: Pick<ConversationSettings, 'room' | 'meeting'>): MeetingAccess | null {
  if (isRestricted(settings)) return 'restricted';
  return settings.room === true ? 'company' : null;
}

/**
 * Whether the person `ref` (per_…, or HUMAN_ID for the first CEO) is invited: by their own member row, or – for the CEO the
 * chat belongs to – by the `human` row (several CEOs share that id, so `ownOf` says whose it is).
 */
export function inMeeting(ref: string, settings: Marked, members: readonly Pick<Member, 'memberId' | 'leftAt'>[]): boolean {
  const active = (id: string) => members.some((member) => member.memberId === id && member.leftAt === undefined);
  if (ref !== HUMAN_ID && active(ref)) return true;
  return active(HUMAN_ID) && (settings.ownOf ?? HUMAN_ID) === ref;
}