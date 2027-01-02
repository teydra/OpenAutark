// A topic offer is not an invitation to the chat. The person or agent still chooses, and
// the room can require admission even from a member. Neither setting changes who sees the chat.
// Owns: the two defaults and the private view for one recipient. Never: grants admission.

import type { ConversationSettings } from './chat.ts';
import { INITIAL_ROOM_ENTRY } from './room-defaults.ts';
import { accessOf } from './meeting.ts';

declare module '../api/methods.ts' {
  interface Methods {
    'calls.roomTopics': { params: Record<string, never>; result: RoomTopic[] };
    'calls.roomReply': { params: RoomReply & { conversationId: string; callId: string }; result: { state: RoomAnswer } };
  }
}

type Room = { id: string; settings: ConversationSettings; archivedAt?: number };

export type RoomEntry = 'open' | 'ask';
export type RoomAnswer = 'approved' | 'pending' | 'denied';
export type RoomAction = 'decline' | 'request' | 'allow' | 'deny' | 'answer' | 'busy';

export interface RoomReply { action: RoomAction; requestId?: string; text?: string }
export interface RoomCandidate { id: string; kind: 'agent' | 'person'; name: string; role: string }

export interface RoomRequest { requestId: string; name: string; kind: 'agent' | 'person' }
export interface RoomTopic {
  conversationId: string;
  callId: string;
  entry: RoomEntry;
  state: 'ready' | RoomAnswer | 'inside';
  offer?: string;
  question?: { id: string; name: string; text: string };
  /** A plan on the PC that runs this meeting can find who fits now. Missing: it cannot, or that PC is older and does not say. */
  canMatch?: true;
  requests: RoomRequest[];
}

export function canMatchRoom(settings: ConversationSettings): boolean {
  return accessOf(settings) === 'company' && !settings.temporary && !settings.source
    && !settings.direct && !settings.ownOf && !settings.outsideLink;
}

/** On in every company meeting until its owner turns it off. Nobody's words are used for it before their own yes (ui/meeting/room-listening.ts). */
export function roomMatching({ settings, archivedAt }: Pick<Room, 'settings' | 'archivedAt'>): boolean {
  return archivedAt === undefined && canMatchRoom(settings)
    && (settings.roomMatching ?? true) === true;
}

export function roomEntry({ settings }: Room): RoomEntry {
  if (settings.temporary || settings.source || !accessOf(settings)) return 'open';
  return settings.roomEntry ?? INITIAL_ROOM_ENTRY[accessOf(settings)!];
}
