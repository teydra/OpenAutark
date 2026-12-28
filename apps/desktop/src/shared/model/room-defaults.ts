// The company's entry choices for new meetings and confirmed moves to Company. Until such a move,
// a missing choice in an older meeting always means INITIAL_ROOM_ENTRY (room-topics.ts).
// Owns: the two initial values and the shape of one settings sync unit. Never: visibility or membership.

import type { MeetingAccess } from './meeting.ts';
import type { RoomEntry } from './room-topics.ts';

export type RoomDefaults = Record<MeetingAccess, RoomEntry>;

export const INITIAL_ROOM_ENTRY = { restricted: 'ask', company: 'open' } as const satisfies RoomDefaults;

export function roomDefaults(saved?: Partial<RoomDefaults>): RoomDefaults {
  return { restricted: saved?.restricted ?? INITIAL_ROOM_ENTRY.restricted, company: saved?.company ?? INITIAL_ROOM_ENTRY.company };
}

export function validRoomDefaults(value: unknown): value is Partial<RoomDefaults> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.entries(value).every(([key, entry]) => (key === 'restricted' || key === 'company') && (entry === 'ask' || entry === 'open'));
}
