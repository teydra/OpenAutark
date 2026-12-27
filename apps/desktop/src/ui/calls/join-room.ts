// A room with no active call starts its first leg; an active one gets a separate joining leg.
// Owns: choosing the answer, join or start path. Never: opens an audio leg itself.

import { isMeeting } from '../../shared/model/meeting.ts';

/**
 * A tap on a chat's call: its header button, and since 22.12.2026 the phone bubble's Call too – that one always started a
 * call, so a room was not entered as a meeting and a call already running there got a second one beside it. A ring is
 * answered; a room opens its meeting's screen; a running call is joined, else one starts.
 */
export function callTap(chat: { id: string; settings: Parameters<typeof isMeeting>[0] }, live: { callId: string; state: string } | undefined, paths: {
  answer: (conversationId: string, callId: string) => Promise<void>;
  meeting: (conversationId: string) => void;
  enter: (conversationId: string, callId?: string) => Promise<void>;
}): Promise<void> {
  if (live?.state === 'ringing') return paths.answer(chat.id, live.callId);
  if (isMeeting(chat.settings)) paths.meeting(chat.id);
  return paths.enter(chat.id, live?.callId);
}

export function joinRoomPath(conversationId: string, callId: string | undefined, paths: {
  join: (conversationId: string, callId: string) => Promise<void>;
  start: (conversationId: string) => Promise<void>;
}): Promise<void> {
  return callId ? paths.join(conversationId, callId) : paths.start(conversationId);
}
