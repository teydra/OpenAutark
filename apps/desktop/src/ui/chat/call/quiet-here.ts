// 3.1.86: this device is in a meeting without the sound. One person can be in a meeting with several devices, the phone to talk and
// the PC for the screen: the runtime plays and hears the person on one of them and keeps the others as quiet legs
// (runtime/rpc/call-attach.ts). A quiet device sees and shows what the others do, with no microphone and nothing played, so the two
// never echo. It comes to be quiet by joining beside the person's other device, or when that one takes the sound over; Join on it
// again brings the sound here (call-start.ts). A call that is no meeting has none of this: the newer device takes it.
// Owns: when this device comes to be quietly in a meeting or is out of it, also when the link comes back. Never: who else asks for it
// (quiet-state.ts), the microphone or the speaker (people-call.ts), whose sound it is (the runtime).

import { effect } from '@preact/signals';
import { isMeeting } from '../../../shared/model/meeting.ts';
import { conversationMap } from '../../lib/chat-map.ts';
import { rpc } from '../../lib/rpc.ts';
import { connectionFailure } from '../../lib/rpc-error.ts';
import { liveCalls } from './call-notices.ts';
import { leaveCall } from './lost-pc.ts';
import { notQuiet, quietCalls, quietHere, sitQuiet } from './quiet-state.ts';
import { talking } from './realtime-call.ts';
import { staying } from './stay.ts';

/** This device is in the chat's call, talking or quietly. */
export const inCall = (conversationId: string): boolean => talking(conversationId) || quietHere(conversationId);

/** Another device of the person took the sound (`callId`: of this call): in a meeting this one stays in. */
export function stayIn(conversationId: string, callId?: string): void {
  const chat = conversationMap.peek().get(conversationId);
  const call = liveCalls.peek().find((one) => one.conversationId === conversationId && one.state === 'running');
  if (chat && isMeeting(chat.settings) && call && (callId ?? call.callId) === call.callId) sitQuiet(conversationId, call.callId);
}

/** The person leaves the meeting on this device; the one with the sound stays. */
export function leaveQuiet(conversationId: string): void {
  const callId = quietCalls.peek().get(conversationId);
  if (!callId) return;
  notQuiet(conversationId);
  void leaveCall(staying(rpc.call), callId).catch(() => undefined);
}

/** Shell-level, once per app start: a call that is over is left, and a link that comes back asks for the place again – never for the sound. */
export function watchQuietHere(): () => void {
  let before: ReadonlySet<string> = new Set();
  const off = effect(() => {
    const now = new Set(liveCalls.value.map((call) => call.callId));
    // only one that was there and is gone: the list may not know a call just joined
    for (const [conversationId, callId] of quietCalls.peek()) if (before.has(callId) && !now.has(callId)) notQuiet(conversationId);
    before = now;
  });
  const offOpen = rpc.onOpen(() => {
    for (const [conversationId, callId] of quietCalls.peek()) {
      void staying(rpc.call)('calls.start', { conversationId, callId, handoff: false }).catch((error: unknown) => {
        if (!connectionFailure(error) && quietCalls.peek().get(conversationId) === callId) notQuiet(conversationId);
      });
    }
  });
  return () => { off(); offOpen(); };
}