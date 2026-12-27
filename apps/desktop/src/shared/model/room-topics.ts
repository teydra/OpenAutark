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
  requests: RoomRequest[];
}

export function canMatchRoom(settings: ConversationSettings): boolean {
  return accessOf(settings) === 'company' && !settings.temporary && !settings.source
    && !settings.direct && !settings.ownOf && !settings.outsideLink;
}

export function roomMatching({ id, settings, archivedAt }: Room): boolean {
  return archivedAt === undefined && canMatchRoom(settings)
    && (settings.roomMatching ?? id === 'ch_default_company_room') === true;
}

export function roomEntry({ settings }: Room): RoomEntry {
  if (settings.temporary || settings.source || !accessOf(settings)) return 'open';
  return settings.roomEntry ?? INITIAL_ROOM_ENTRY[accessOf(settings)!];
}
