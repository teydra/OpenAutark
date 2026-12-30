// 3.1.86: this device is in a meeting without the sound. One person can be in a meeting with several devices, the phone to talk and
// the PC for the screen: the runtime plays and hears the person on one of them and keeps the others as quiet legs
// (runtime/rpc/call-attach.ts). A quiet device sees and shows what the others do, with no microphone and nothing played, so the two
// never echo. It comes to be quiet by joining beside the person's other device, or when that one takes the sound over; Join on it
// again brings the sound here (call-start.ts). A call that is no meeting has none of this: the newer device takes it.
// Owns: which meetings this device is quietly in, and that it stays in them when the link comes back. Never: the microphone or the
// speaker (people-call.ts), whose sound it is (the runtime).

import { effect, signal } from '@preact/signals';
import { isMeeting } from '../../../shared/model/meeting.ts';
import { conversationMap } from '../../lib/chat-map.ts';
import { rpc } from '../../lib/rpc.ts';
import { connectionFailure } from '../../lib/rpc-error.ts';
import { liveCalls } from './call-notices.ts';
import { leaveCall } from './lost-pc.ts';
import { talking } from './realtime-call.ts';
import { staying } from './stay.ts';

/** The call of each chat this device is quietly in. */
const quiet = signal<ReadonlyMap<string, string>>(new Map());

function put(conversationId: string, callId: string | undefined): void {
  if (quiet.peek().get(conversationId) === callId) return;
  const next = new Map(quiet.peek());
  if (callId) next.set(conversationId, callId); else next.delete(conversationId);
  quiet.value = next;
}

/** The meeting's call this device is in without the sound, else undefined. */
export const quietCall = (conversationId: string): string | undefined => quiet.value.get(conversationId);
export const quietHere = (conversationId: string): boolean => quietCall(conversationId) !== undefined;

/** This device is in the chat's call, talking or quietly. */
export const inCall = (conversationId: string): boolean => talking(conversationId) || quietHere(conversationId);

/** It joined beside the person's device that has the sound. */
export const sitQuiet = (conversationId: string, callId: string): void => put(conversationId, callId);
/** It has the sound now, or is out. */
export const notQuiet = (conversationId: string): void => put(conversationId, undefined);

/** Another device of the person took the sound (`callId`: of this call): in a meeting this one stays in. */
export function stayIn(conversationId: string, callId?: string): void {
  const chat = conversationMap.peek().get(conversationId);
  const call = liveCalls.peek().find((one) => one.conversationId === conversationId && one.state === 'running');
  if (chat && isMeeting(chat.settings) && call && (callId ?? call.callId) === call.callId) put(conversationId, call.callId);
}

/** The person leaves the meeting on this device; the one with the sound stays. */
export function leaveQuiet(conversationId: string): void {
  const callId = quiet.peek().get(conversationId);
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
    for (const [conversationId, callId] of quiet.peek()) if (before.has(callId) && !now.has(callId)) notQuiet(conversationId);
    before = now;
  });
  const offOpen = rpc.onOpen(() => {
    for (const [conversationId, callId] of quiet.peek()) {
      void staying(rpc.call)('calls.start', { conversationId, callId, handoff: false }).catch((error: unknown) => {
        if (!connectionFailure(error) && quiet.peek().get(conversationId) === callId) notQuiet(conversationId);
      });
    }
  });
  return () => { off(); offOpen(); };
}