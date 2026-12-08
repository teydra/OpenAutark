// A chat's voice mode in the chat header: one fixed 32×32 call cell (lib/header.tsx), rendered for every chat that
// may talk (else an inert placeholder of the same size). Tap while voice or realtime voice runs in this chat → it
// stops (phone-disconnect, danger tint). Otherwise it starts: with settings.voice.realtime 'auto' realtime voice first
// (the audio output is made inside the tap – prepareRealtimeOutput); when that cannot start, or ends by itself, the
// chat's voice conversation takes over (composer/voice.ts startVoice). With 'off' the voice conversation directly.
// Both are this device's one call in the chat (its bubble, runtime/calls/call-log.ts): the voice conversation joins the call
// a realtime session opened, and End ends it. Only its icon, label and tone change – nothing beside it moves.
// B-081: answerCall takes a call – an agent's ring (the status line's Accept, call-notices.ts) or a call on another
// device (Take over); the cell does the same while this chat's call rings or runs elsewhere. A part that ends because
// another device took the call over (TAKEN_OVER) ends quietly: no fallback, no error.
// B-085: while this device talks in the chat the cell is a slot holding the same End button plus the floating call
// card (CallCard.tsx), which it lays into the chat column of its own chat view – so the card lives exactly as long as
// the call shows here, and its Hang up is the cell's End.
// Owner 18.11.2026: a call asked for by the floating to-do button (lib/router.ts callRequest) starts once the cell shows.
// Owner 19.11.2026: answerCall with `join` (the status line's Join beside Take over, call-notices.ts) joins the running call
// beside the devices in it (calls.start with join) and then talks in it with the voice conversation – never realtime, whose
// session would be a call of its own; when talking cannot start here, this device leaves again.
// Team-Call 21.11.2026: while another person's call runs in the chat (LiveCall.others) the cell is Join – it joins them.
// Calls rebuilt (DESIGN 07.12.2026 §2.1): while no call runs or rings here, a tap opens the call sheet (calls/CallSheet.tsx)
// and its main button starts the call (a call of this chat starts as before; a pick or the whole system opens through
// calls.start with its scope first). The cell's label is "Call". hangUp is the in-call screen's Hang up.
// Calls rebuilt P4b: before both, when Auto's engine runs on WebRTC (calls.engines) the call starts on this device's media
// leg (realtime-call.ts startLive); a leg that cannot connect hands its call to the voice conversation.
// Owns: the cell's states and what a tap starts. Never: the voice loop (voice.ts) or realtime audio (realtime-call.ts).

import { iosStoreTextOnly } from '../../lib/store-text-only.ts';
import { useEffect, useRef, useState } from 'preact/hooks';
import { TAKEN_OVER } from '../../../shared/model/call.ts';
import type { ConversationSummary } from '../../../shared/model/chat.ts';
import type { HeaderCell } from '../../lib/header.tsx';
import { cellClass } from '../../lib/header-model.ts';
import { callRequest } from '../../lib/router.ts';
import { rpc } from '../../lib/rpc.ts';
import { voiceSessions } from '../../lib/shell-state.ts';
import { settings } from '../../lib/store.ts';
import { toastError } from '../../lib/toasts.ts';
import { Icon } from '../../lib/ui.tsx';
import { conversationAvailable, startVoice, stopVoice } from '../composer/voice.ts';
import { CallCard } from './CallCard.tsx';
import { CallSheet } from '../../calls/CallSheet.tsx';
import { joinRoomPath } from '../../calls/join-room.ts';
import { demo, dropLive, liveInChat, setTalkIn, startScoped } from '../../calls/call-live-store.ts';
import { liveCalls } from './call-notices.ts';
import { discardRealtimeOutput, LiveFailed, liveEngine, liveMiss, prepareRealtimeOutput, realtimeChat, reportMiss, startLive, startRealtime, stopRealtime } from './realtime-call.ts';

/** The call cell's id (`.frame-header [data-cell="call"]`). */
export const CALL_CELL = 'call';

/** This chat may talk on this connection (no system chats; never in the iPhone Store build, which has no voice). */
export function callable(chat: ConversationSummary): boolean {
  return !iosStoreTextOnly() && !chat.settings.system && conversationAvailable();
}

/** Voice or realtime voice runs in this chat on this device. */
export function talking(conversationId: string): boolean {
  return realtimeChat.value === conversationId || voiceSessions.value.some((chat) => chat.conversationId === conversationId);
}

/** Starts the chat's voice mode from the tap: realtime voice when it is on, else (or when it fails) the voice conversation. */
async function startCall(conversationId: string, callId?: string): Promise<void> {
  if (iosStoreTextOnly()) throw new Error('Voice calls are unavailable in this app.');
  // Calls rebuilt P4b: Auto's engine runs on WebRTC (ChatGPT Live on the plan, GPT-Live) – this device's media leg carries it;
  // when it cannot connect, the voice conversation takes the call it opened (the runtime started the free voice for it)
  const output = prepareRealtimeOutput(); // inside the tap: mobile browsers keep a later one suspended
  liveMiss.value = null;
  const live = await liveEngine(conversationId);
  // 3.1.100: the free voice never takes over in silence – the live voice's miss is said in the call first
  let miss = live && 'miss' in live ? live.miss : undefined;
  const free = (id?: string) => { if (miss) reportMiss(conversationId, miss, id); return startVoice(conversationId, id); };
  if (live && 'engine' in live) {
    try {
      await startLive(conversationId, (reason) => {
        if (!reason || reason === TAKEN_OVER) return; // the call ended, or goes on on another device
        toastError(new Error(reason), 'Live voice ended');
        void startVoice(conversationId); // the call goes on in the chat's voice conversation
      }, output, callId);
    } catch (error) {
      discardRealtimeOutput(output);
      miss = { engine: live.engine, why: (error as Error)?.message || 'the live voice did not connect' };
      await free(error instanceof LiveFailed ? error.callId : callId);
    }
    return;
  }
  if (settings.peek()?.voice?.realtime !== 'auto') { discardRealtimeOutput(output); await free(callId); return; }
  try {
    await startRealtime(conversationId, (reason) => {
      if (reason === TAKEN_OVER) return; // B-081: the call goes on on another device
      if (reason) toastError(new Error(reason), 'Realtime voice ended');
      void startVoice(conversationId); // the call goes on in the chat's voice conversation
    }, undefined, output, callId);
  } catch {
    discardRealtimeOutput(output);
    await free(callId); // no realtime model here (or it failed): the voice conversation
  }
}

/** Owner 19.11.2026: this device joins the running call beside the devices in it, then talks in it (the voice conversation finds it). */
async function joinCall(conversationId: string, callId: string): Promise<void> {
  if (iosStoreTextOnly()) throw new Error('Voice calls are unavailable in this app.');
  await rpc.call('calls.start', { conversationId, callId, join: true });
  if (!(await startVoice(conversationId))) await rpc.call('calls.end', { callId }).catch(() => undefined);
}

/** B-081: takes the call `callId` on this device – answers a ring or takes it over from another device; `join`: joins it beside them. Call from the tap. */
export function answerCall(conversationId: string, callId: string, join = false): Promise<void> {
  return (join ? joinCall(conversationId, callId) : startCall(conversationId, callId)).catch((error: unknown) => toastError(error, join ? 'Call not joined' : 'Call not taken'));
}

/** Join a running room beside its members, or start its first leg. */
export function joinRoom(conversationId: string, callId?: string): Promise<void> {
  return joinRoomPath(conversationId, callId, { join: (id, call) => answerCall(id, call, true), start: (id) => startScoped({ conversationId: id }).then(() => undefined) });
}

/** Explicitly move this person's room leg here. */
export async function moveCallHere(conversationId: string, callId: string): Promise<void> {
  try {
    await rpc.call('calls.start', { conversationId, callId, takeover: true });
    if (!(await startVoice(conversationId))) await rpc.call('calls.end', { callId }).catch(() => undefined);
  } catch (error) { toastError(error, 'Call not moved'); }
}

/** Ends the chat's voice mode on this device. */
function endCall(conversationId: string): void {
  if (realtimeChat.peek() === conversationId) stopRealtime();
  void stopVoice(conversationId);
}

setTalkIn(startCall); // Calls rebuilt: the call sheet's main button talks in its chat's call the way this cell did

/** Calls rebuilt: Hang up on the in-call screen and the pill's screen – this device leaves the call (the demo's call is forgotten). */
export function hangUp(conversationId: string, callId?: string): void {
  if (demo) { if (callId) dropLive(callId); return; }
  endCall(conversationId);
}

/** This device is in the chat's call – it talks there, or the demo shows a call in it. */
function inCallHere(conversationId: string): boolean {
  return talking(conversationId) || (!!demo && !!liveInChat(conversationId));
}

const LEAVE_CLASS = cellClass({ id: CALL_CELL, icon: 'phone-disconnect', label: 'End voice', tone: 'danger', class: 'call-cell call-leave' });
const START_CLASS = cellClass({ id: CALL_CELL, icon: 'phone', label: 'Call', class: 'call-cell call-start' });

/** Calls rebuilt (DESIGN §2.1): the cell while no call runs here – a tap opens the call sheet, whose main button starts the call. */
function CallStart(props: { chat: ConversationSummary }) {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button ref={button} type="button" class={`icon-button ${START_CLASS}`} aria-label="Call" title="Call" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="phone" size={18} />
      </button>
      <CallSheet open={open} onClose={() => setOpen(false)} anchor={button.current} chat={props.chat} />
    </>
  );
}

/** The cell while this device talks here: End (the look of a danger cell) and the call card in this chat's column. */
function CallLeave(props: { chat: ConversationSummary }) {
  const button = useRef<HTMLButtonElement>(null);
  const end = () => hangUp(props.chat.id, liveInChat(props.chat.id)?.callId);
  return (
    <>
      <button ref={button} type="button" class={`icon-button ${LEAVE_CLASS}`} aria-label="End voice" title="End voice" onClick={end}>
        <Icon name="phone-disconnect" size={18} />
      </button>
      <CallCard chat={props.chat} anchor={button} onHangUp={end} />
    </>
  );
}

/** The header's call cell: Talk → End in the same box (busy while it starts); Answer / Take over while this chat's call rings or runs elsewhere. */
export function useCallCell(chat: ConversationSummary): HeaderCell {
  const [busy, setBusy] = useState(false);
  // Owner 18.11.2026: the floating to-do button's Call opens this chat with its call asked for (lib/router.ts callRequest)
  const asked = callRequest.value === chat.id;
  useEffect(() => {
    if (!asked) return;
    callRequest.value = null;
    if (!callable(chat) || talking(chat.id)) return;
    setBusy(true);
    void startCall(chat.id).catch((error: unknown) => toastError(error)).finally(() => setBusy(false));
  }, [asked, chat.id]);
  if (!callable(chat)) return { id: CALL_CELL, placeholder: true };
  if (inCallHere(chat.id)) return { id: CALL_CELL, slot: <CallLeave chat={chat} /> };
  const live = liveCalls.value.find((call) => call.conversationId === chat.id && (call.state === 'running' || (call.until ?? 0) > Date.now()));
  // Groups have a standing voice room: join directly, without opening the ringing call sheet.
  const group = !chat.settings.direct;
  if (!live && !busy && !group) return { id: CALL_CELL, slot: <CallStart chat={chat} /> };
  const start = () => {
    setBusy(true);
    const started = live?.state === 'ringing' ? answerCall(chat.id, live.callId) : joinRoom(chat.id, live?.callId);
    void started.catch((error: unknown) => toastError(error)).finally(() => setBusy(false));
  };
  const label = live ? (live.state === 'ringing' ? 'Answer' : 'Join') : group ? 'Join' : 'Call';
  return { id: CALL_CELL, icon: 'phone', label, busy, class: 'call-cell call-start', onClick: start };
}
