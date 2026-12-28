// 3.1.184 (owner 10.12.2026: join and leave a meeting freely, no ringing): the doors of a meeting – a room's own screen
// (#/meeting/<chatId>, MeetingView.tsx). Open it (the Meetings page, the room chat's header, the "In meeting" bar), join
// it with one tap (the room's one join path, chat/call/CallHeader.tsx joinRoom; its one leave path is hangUp – this
// device only, the meeting goes on for the others), and whether this device is in it now.
// Owns: those steps. Never: starts or ends audio itself, or decides who is in (the runtime).

import { signal } from '@preact/signals';
import type { CallMember } from '../../shared/model/call.ts';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { DEFAULT_RELAY } from '../../shared/model/relay.ts';
import { isMeeting } from '../../shared/model/meeting.ts';
import { chatTitle } from '../lib/chat-face.tsx';
import { navigate } from '../lib/router.ts';
import { selfIdentity } from '../lib/self-identity.ts';
import { conversationMap, settings } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { liveCalls } from '../chat/call/call-notices.ts';
import { inCallHere, joinRoom } from '../chat/call/CallHeader.tsx';
import { startOnce } from '../chat/call/start-turn.ts';
import { demo, demoSeat, liveInChat, startScoped } from '../calls/call-live-store.ts';
import { fakeMembers } from '../calls/fake-live.ts';
import { roomDoor, useRoomTopics } from './room-topics.ts';

/** Whether the chat is a meeting: its meetings have their own screen (a group's or a 1:1's call stays in its chat). */
export function isRoom(conversationId: string): boolean {
  const chat = conversationMap.value.get(conversationId);
  return !!chat && isMeeting(chat.settings);
}

/** A meeting's name: the room's own title (a chat's title would put a lone agent's name before it: "Ben · Standup"). */
export function meetingName(chat: ConversationSummary): string {
  return (isMeeting(chat.settings) && chat.title?.trim()) || chatTitle(chat);
}

// The screen, room list and Join all read the same running call, including on a PC without its live state.
export function runningMeeting(conversationId: string): { callId?: string; members: readonly CallMember[] } {
  if (demo) {
    const state = liveInChat(conversationId);
    return state ? { callId: state.callId, members: fakeMembers(state, selfIdentity(settings.value?.profile).name) } : { members: [] };
  }
  const call = liveCalls.value.find((one) => one.conversationId === conversationId && one.state === 'running');
  if (call) return { callId: call.callId, members: call.members ?? [] };
  const local = liveInChat(conversationId);
  return local?.state === 'running' ? { callId: local.callId, members: [] } : { members: [] };
}

/** The call seen at the tap only. An idle-room tap may start it; a stale Join must never become Start. */
export async function joinMeeting(conversationId: string, callId?: string): Promise<void> {
  if (inCallHere(conversationId)) return;
  if (demo) {
    const state = liveInChat(conversationId);
    if (state) demoSeat(state.callId, true);
    else await startScoped({ conversationId });
    return;
  }
  const chat = conversationMap.peek().get(conversationId);
  if (runningMeeting(conversationId).callId !== callId || (callId && (!chat || roomDoor(chat, callId, useRoomTopics()) !== 'Join'))) {
    throw new Error('The meeting changed. Please check again.');
  }
  await startOnce(conversationId, () => joinRoom(conversationId, callId));
}

/** Guests come through Autark's own relay, the only one their page may reach: with another one set there is no guest link. */
export function canInvite(): boolean {
  const devices = settings.value?.devices;
  return !!devices && (devices.relay ?? DEFAULT_RELAY) === DEFAULT_RELAY;
}

/** The meeting whose screen makes its guest link as it opens (MeetingView.tsx takes it once). */
export const inviteTo = signal<string | undefined>(undefined);

/** Opens the room's meeting screen; `join`: and joins it with this tap; `invite`: and makes its guest link. */
export function openMeeting(conversationId: string, options: { join?: boolean; callId?: string; invite?: boolean } = {}): void {
  inviteTo.value = options.invite ? conversationId : undefined;
  navigate({ view: 'meeting', chat: conversationId });
  if (options.join) void joinMeeting(conversationId, options.callId).catch((error: unknown) => toastError(error, 'Meeting not joined'));
}
