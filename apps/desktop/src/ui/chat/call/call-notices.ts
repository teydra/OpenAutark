// An agent's call and a call on another device in the status line (shell/StatusLine.tsx registers it; an overlay line).
// One signal fed by the 'calls.live' event and loaded again after every (re)connect – no polling –, and a pure provider:
//   ringing:  "<Agent> calls · AI voice (machine-generated) · <why>"  [Accept] (CallHeader.tsx answerCall) [Decline]
//   running elsewhere: "Sound on <device> · <name>: <last line>"  [Join] – Join brings this device in (answerCall with join)
//   and opens the call's chat first, so its call card shows; the person's own join brings the call's voice here
//   (runtime/calls/call-attach.ts) and the device it left shows this line again.
//   another person's call (LiveCall.others): "Call with <who is in> · <name>: <last line>"  [Join]
//   that call while this window shows its camera or screen there: "Your screen is shared · Call with …"  [Stop] [Open]
// While the page's PC does not answer, no running call of a chat is offered (offeredCalls); a meeting keeps its card.
// While a call rings here the person's ring tone plays (ring-tone.ts, notifications.ringtone) for the ring's remaining time,
// whatever the chat's notification level says; it stops when the ring leaves the list or this device talks in that chat.
// The one timer is armed for the ring's end, so the line goes even before the runtime's next list.
// Registering also starts people audio (people-call.ts watchPeopleAudio). The chat on screen is shownConversationId.
// Owns: that signal, the provider, when the tone plays. Never: decides a call's state (runtime/calls/ring.ts) or starts audio input.

import { iosStoreTextOnly } from '../../lib/store-text-only.ts';
import { computed, effect, signal } from '@preact/signals';
import { AI_VOICE_NOTICE, type LiveCall } from '../../../shared/model/call.ts';
import { isMeeting } from '../../../shared/model/meeting.ts';
import { navigate, route } from '../../lib/router.ts';
import { rpc } from '../../lib/rpc.ts';
import { liveList } from '../../lib/use-load.ts';
import { onChatRemoved } from '../../lib/chat-map.ts';
import { conversationMap, settings, shownConversationId } from '../../lib/store.ts';
import { toastError } from '../../lib/toasts.ts';
import { isTaken, takeRing } from '../../calls/accepted-call.ts';
import { onNative } from '../../pwa/native-port.ts';
import { callLinkLost } from './call-link.ts';
import { watchPeopleAudio } from './people-call.ts';
import { callShare, callShares, stopShare } from './call-view.ts';
import { playRing, stopRing } from './ring-tone.ts';
import { NOTICE_PRIORITY, registerNotice, type Notice, type NoticeAction } from '../../shell/notices.ts';

/** The ringing and running calls of the person (empty until the runtime answered): a liveList (lib/use-load.ts) – the 'calls.live' event carries the whole list. */
const callList = liveList<'calls.live', LiveCall>({ method: 'calls.live', read: (answer) => answer.calls, replace: ['calls.live'] });
export const liveCalls = callList.items;
/** Whether the page's PC has answered with that list yet. */
export const callsLoaded = callList.loaded;
/**
 * 7.1.10: the calls to offer the person. While the page's PC does not answer, the list is only its last answer and a running
 * call in it may be gone with that PC: none is offered to join until the link is back. The call itself is left as it is.
 */
export const offeredCalls = computed(() => callLinkLost.value ? liveCalls.value.filter((call) => call.state !== 'running') : liveCalls.value);
/** Bumped when a ring's time is over (one armed timer), so the providers read the clock again. */
const ringClock = signal(0);

/** The rings the Android app shows itself ({t:'call.native', ids}): its own card, notice and tone. */
const nativeRings = signal<ReadonlySet<string>>(new Set());
onNative('call.native', (msg) => { nativeRings.value = new Set(Array.isArray(msg.ids) ? msg.ids.filter((id): id is string => typeof id === 'string') : []); });

export interface CallNoticeContext { now: number; open: string | null; talking(conversationId: string): boolean; meeting?: string; room?(call: LiveCall): Notice | undefined; sharing?: { callId: string; kind: 'screen' | 'camera' | 'both' } }
export interface CallNoticeActions { answer(conversationId: string, callId: string, join?: boolean): unknown; decline(callId: string): unknown; open(conversationId: string): void; stop(conversationId: string): void }

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** The calls that ring on this device now (not where it already talks in that chat, not a ring the page is answering). */
export function ringingHere(calls: readonly LiveCall[], context: Pick<CallNoticeContext, 'now' | 'talking'>): LiveCall[] {
  return calls.filter((call) => call.state === 'ringing' && (call.until ?? 0) > context.now &&
    !context.talking(call.conversationId) && !nativeRings.value.has(call.callId) && !isTaken(call.callId, context.now));
}

/** Both the card and the line open a meeting's screen, a direct call's chat. */
export function openCall(conversationId: string): void {
  const chat = conversationMap.value.get(conversationId);
  navigate(chat && isMeeting(chat.settings) ? { view: 'meeting', chat: conversationId } : { view: 'chat', id: conversationId });
}

export function declineRing(callId: string, demo = false): Promise<void> {
  return takeRing(callId, async () => demo || (await rpc.call('calls.decline', { callId })).ok)
    .catch((error: unknown) => toastError(error, 'Call not declined'));
}

/**
 * Calls rebuilt (DESIGN 07.12.2026 §2.5): a ring plays its tone only when its alert is 'sound' – a display-only ring
 * (chosen by the caller) shows the same line without any sound. A ring without an
 * alert (a linked PC on an older Autark) rings as before.
 */
export function ringsAloud(call: Pick<LiveCall, 'alert'>): boolean {
  return call.alert === undefined || call.alert === 'sound';
}

/**
 * The status line's call lines: a ring with Accept / Decline, a call on another device with Join – the one way in, for
 * the person's own call (its voice comes here) as for another person's (this device joins beside them).
 */
export function callNotices(calls: readonly LiveCall[], context: CallNoticeContext, actions: CallNoticeActions): Notice[] {
  const ringing = ringingHere(calls, context).map((call): Notice => ({
    id: `ring:${call.callId}`, tone: 'info', text: `${call.agentName ?? 'An agent'} calls · ${AI_VOICE_NOTICE}${call.why ? ` · ${clip(call.why, 120)}` : ''}`, priority: NOTICE_PRIORITY.ring,
    actions: [
      { label: 'Accept', primary: true, run: () => { if (context.open !== call.conversationId) actions.open(call.conversationId); return actions.answer(call.conversationId, call.callId); } },
      { label: 'Decline', run: () => actions.decline(call.callId) },
    ],
  }));
  // A linked member's seat counts as talking, so the call they share into is taken along.
  const elsewhere = calls.filter((call) => call.state === 'running' && call.conversationId !== context.meeting && (context.sharing?.callId === call.callId || !context.talking(call.conversationId))).map((call): Notice => {
    const join: NoticeAction = { label: 'Join', run: () => { if (context.open !== call.conversationId) actions.open(call.conversationId); return actions.answer(call.conversationId, call.callId, true); } };
    const last = call.last ? ` · ${call.last.name}: ${clip(call.last.text, 90)}` : '';
    // Another person's call – this device joins them, it takes nobody's place
    const where = call.others ? `Call with ${call.device ?? 'someone'}` : `Sound on ${call.soundOn ?? call.device ?? 'another device'}`;
    const text = `${where}${last}`;
    // A seat in a meeting on another PC has no in-call pill: away from the meeting, this line says what is shared.
    if (context.sharing?.callId === call.callId) return {
      id: `call-on:${call.callId}`, tone: 'warn', text: `Your ${context.sharing.kind === 'both' ? 'screen is shared · Camera on' : context.sharing.kind + ' is shared'} · ${where}`, priority: NOTICE_PRIORITY.call,
      actions: [{ label: 'Stop', primary: true, run: () => actions.stop(call.conversationId) }, { label: 'Open', run: () => actions.open(call.conversationId) }],
    };
    const room = context.room?.(call);
    if (room) return room;
    return {
      id: `call-on:${call.callId}`, tone: 'info', text, detail: call.last?.text, priority: NOTICE_PRIORITY.call,
      actions: [{ ...join, primary: true }],
    };
  });
  return [...ringing, ...elsewhere];
}

// ------------------------------------------------------------------ registration

let watching = false;

/** Follows the calls once (idempotent): the event, a load after every (re)connect, the ring's end and the tone. */
function watchCalls(talking: CallNoticeContext['talking']): void {
  if (watching) return;
  watching = true;
  callList.hold(); // for the window's life: read, again after every reconnect, and the event's list
  let armed: ReturnType<typeof setTimeout> | undefined;
  effect(() => {
    void ringClock.value;
    const ringing = ringingHere(liveCalls.value, { now: Date.now(), talking });
    if (armed !== undefined) clearTimeout(armed);
    armed = undefined;
    if (!ringing.length) { stopRing(); return; }
    const loud = ringing.filter(ringsAloud);
    if (loud.length) playRing(Math.max(...loud.map((call) => call.until ?? 0)), Math.max(...loud.map((call) => call.phoneRing?.volume ?? 100)), settings.value?.notifications.ringtone); else stopRing();
    armed = setTimeout(() => { armed = undefined; ringClock.value += 1; }, Math.max(0, Math.min(...ringing.map((call) => call.until ?? 0)) - Date.now()) + 50);
  });
}

/** Registers the provider (once per app start); `answer`, `talking` and `leave` come from the chat header (CallHeader.tsx). */
export function registerCallNotices(header: { answer: CallNoticeActions['answer']; talking: CallNoticeContext['talking']; room?: CallNoticeContext['room']; leave: (conversationId: string) => void }): () => void {
  if (iosStoreTextOnly()) return () => {};
  watchCalls(header.talking);
  watchPeopleAudio(liveCalls, header.talking); // People in a call hear each other in every view
  // Removed from the chat: this device's microphone, camera and shared screen end now, not after the call's drop grace.
  const offRemoved = onChatRemoved(header.leave);
  const actions: CallNoticeActions = {
    answer: header.answer,
    decline: declineRing,
    open: openCall,
    stop: stopShare,
  };
  const offNotice = registerNotice(() => {
    void ringClock.value;
    const at = route.value, share = callShare.value;
    return callNotices(offeredCalls.value, { now: Date.now(), open: shownConversationId.value, talking: header.talking, room: header.room, ...(at.view === 'meeting' && !at.messages ? { meeting: at.chat } : {}), ...(share?.seat ? { sharing: { callId: share.callId, kind: callShares.value.length > 1 ? 'both' : share.kind } } : {}) }, actions);
  });
  return () => { offRemoved(); offNotice(); };
}
