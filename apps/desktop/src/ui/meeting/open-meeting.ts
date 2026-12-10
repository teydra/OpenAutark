// 3.1.184 (owner 10.12.2026: join and leave a meeting freely, no ringing): the doors of a meeting – a room's own screen
// (#/meeting/<chatId>, MeetingView.tsx). Open it (the Meetings page, the room chat's header, the "In meeting" bar), join
// it with one tap (the room's one join path, chat/call/CallHeader.tsx joinRoom), leave it (this device only – the
// meeting goes on for the others), and whether this device is in it now.
// Owns: those steps. Never: starts or ends audio itself, or decides who is in (the runtime).

import type { CallMember } from '../../shared/model/call.ts';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { chatTitle } from '../lib/chat-face.tsx';
import { navigate } from '../lib/router.ts';
import { selfIdentity } from '../lib/self-identity.ts';
import { conversationMap, settings } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { liveCalls } from '../chat/call/call-notices.ts';
import { hangUp, joinRoom, talking } from '../chat/call/CallHeader.tsx';
import { demo, demoHere, demoSeat, liveInChat, startScoped } from '../calls/call-live-store.ts';
import { fakeMembers } from '../calls/fake-live.ts';

/** Whether the chat is a room: its meetings have their own screen (a group's or a 1:1's call stays in its chat). */
export function isRoom(conversationId: string): boolean {
  return conversationMap.value.get(conversationId)?.settings.room === true;
}

/** A meeting's name: the room's own title (a chat's title would put a lone agent's name before it: "Ben · Standup"). */
export function meetingName(chat: ConversationSummary): string {
  return (chat.settings.room && chat.title?.trim()) || chatTitle(chat);
}

/** This device is in the room's meeting – it talks there, or the demo shows it in. */
export function inMeeting(conversationId: string): boolean {
  if (talking(conversationId)) return true;
  const state = demo ? liveInChat(conversationId) : undefined;
  return !!state && demoHere(state);
}

/** Who is in the room's meeting now: calls.live's roster, the same on every PC (a demo window: its drawn call's). */
export function meetingMembers(conversationId: string): readonly CallMember[] {
  if (demo) {
    const state = liveInChat(conversationId);
    return state ? fakeMembers(state, selfIdentity(settings.value?.profile).name) : [];
  }
  return liveCalls.value.find((call) => call.conversationId === conversationId && call.state === 'running')?.members ?? [];
}

/** Joins the running meeting, or starts it when nobody is there. Call from the tap. */
export async function joinMeeting(conversationId: string): Promise<void> {
  if (inMeeting(conversationId)) return;
  if (demo) {
    const state = liveInChat(conversationId);
    if (state) demoSeat(state.callId, true);
    else await startScoped({ conversationId });
    return;
  }
  const live = liveCalls.value.find((call) => call.conversationId === conversationId && call.state === 'running');
  await joinRoom(conversationId, live?.callId);
}

/** Leaves on this device; the others stay in. */
export function leaveMeeting(conversationId: string, callId: string | undefined): void {
  if (demo) { if (callId) demoSeat(callId, false); return; }
  hangUp(conversationId, callId);
}

/** Opens the room's meeting screen; `join`: and joins it with this tap. */
export function openMeeting(conversationId: string, options: { join?: boolean } = {}): void {
  navigate({ view: 'meeting', chat: conversationId });
  if (options.join) void joinMeeting(conversationId).catch((error: unknown) => toastError(error, 'Meeting not joined'));
}
