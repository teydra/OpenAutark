// A chat's voice mode in the chat header: one fixed 32×32 call cell (lib/header.tsx), rendered for every chat that
// may talk (else an inert placeholder of the same size). Tap while voice or realtime voice runs in this chat → it
// stops (phone-disconnect, danger tint). Otherwise it starts the way call-start.ts says (live or realtime voice, else the
// voice conversation).
// All of them are this device's one call in the chat (its bubble, runtime/calls/call-log.ts): the voice conversation joins
// the call a realtime session opened, and End ends it. Only its icon, label and tone change – nothing beside it moves.
// B-081: answerCall takes a call – an agent's ring (the status line's Accept, call-notices.ts); the cell does the same.
// Calls v3 (08.12.2026) / 3.1.182: a running call elsewhere is joined (the cell and the status line's Join) – the person's
// own call comes here with its voice by that join, no separate button.
// B-085: while this device talks in the chat the cell is a slot holding the same End button plus the floating call
// card (CallCard.tsx), which it lays into the chat column of its own chat view – so the card lives exactly as long as
// the call shows here, and its Hang up is the cell's End.
// Owner 18.11.2026: a call asked for by the floating to-do button (lib/router.ts callRequest) starts once the cell shows.
// Team-Call 21.11.2026: while another person's call runs in the chat (LiveCall.others) the cell is Join – it joins them.
// Calls rebuilt (DESIGN 07.12.2026 §2.1): while no call runs or rings here, a tap in a 1:1 opens the call sheet
// (calls/CallSheet.tsx) and its main button starts the call (a call of this chat starts as before; a pick or the whole
// system opens through calls.start with its scope first); a chat with a room (calls-list-model.ts joinsDirectly) is joined
// directly. hangUp is the in-call screen's Hang up.
// Owns: the cell's states and what a tap starts. Never: how the talking starts (call-start.ts).

import { iosStoreTextOnly } from '../../lib/store-text-only.ts';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { ConversationSummary } from '../../../shared/model/chat.ts';
import type { HeaderCell } from '../../lib/header.tsx';
import { cellClass } from '../../lib/header-model.ts';
import { callRequest, navigate } from '../../lib/router.ts';
import { voiceSessions } from '../../lib/shell-state.ts';
import { toastError } from '../../lib/toasts.ts';
import { Icon } from '../../lib/ui.tsx';
import { conversationAvailable, stopVoice } from '../composer/voice.ts';
import { CallCard } from './CallCard.tsx';
import { answerRing, joinCall, startCall } from './call-start.ts';
import { takeRing } from '../../calls/accepted-call.ts';
import { joinsDirectly } from '../../calls/calls-list-model.ts';
import { CallSheet } from '../../calls/CallSheet.tsx';
import { joinRoomPath } from '../../calls/join-room.ts';
import { conversationMap } from '../../lib/store.ts';
import { demo, demoHere, demoSeat, dropLive, liveInChat, setTalkIn, startScoped } from '../../calls/call-live-store.ts';
import { liveCalls } from './call-notices.ts';
import { stopShare } from './call-view.ts';
import { realtimeChat, stopRealtime, talking } from './realtime-call.ts';

export { talking };

/** The call cell's id (`.frame-header [data-cell="call"]`). */
export const CALL_CELL = 'call';

/** This chat may talk on this connection (no system chats; never in the iPhone Store build, which has no voice). */
export function callable(chat: ConversationSummary): boolean {
  return !iosStoreTextOnly() && !chat.settings.system && conversationAvailable();
}

// A join is not an answer: only a ring has to be held quiet while the microphone opens.
export function answerCall(conversationId: string, callId: string, join = false): Promise<void> {
  if (join) return joinCall(conversationId, callId).catch((error: unknown) => toastError(error, 'Call not joined'));
  return takeRing(callId, () => answerIncoming(conversationId, callId));
}

/** The tap and a confirmed Android Accept both come here. False gives a failed answer back for another tap. */
export async function answerIncoming(conversationId: string, callId: string): Promise<boolean> {
  if (demo || talking(conversationId)) return true;
  await answerRing(conversationId, callId).catch((error: unknown) => toastError(error, 'Call not taken'));
  return talking(conversationId);
}

/** Join a running room beside its members, or start its first leg. */
export function joinRoom(conversationId: string, callId?: string): Promise<void> {
  return joinRoomPath(conversationId, callId, { join: (id, call) => answerCall(id, call, true), start: (id) => startScoped({ conversationId: id }).then(() => undefined) });
}

/** Ends the chat's voice mode on this device. */
function endCall(conversationId: string): void {
  if (realtimeChat.peek() === conversationId) stopRealtime();
  void stopVoice(conversationId);
}

setTalkIn((conversationId, callId) => startCall(conversationId, callId)); // Calls rebuilt: the call sheet's main button talks in its chat's call the way this cell did

/** Calls rebuilt: Hang up on the in-call screen and the pill's screen – this device leaves the call (the demo's call is forgotten). */
export function hangUp(conversationId: string, callId?: string): void {
  stopShare(conversationId); // what this device shows ends with its call at the tap
  if (demo) {
    if (!callId) return;
    if (conversationMap.value.get(conversationId)?.settings.room) demoSeat(callId, false); // a room's meeting goes on for the others
    else dropLive(callId);
    return;
  }
  endCall(conversationId);
}

/** This device is in the chat's call – it talks there, or the demo shows a call in it. */
function inCallHere(conversationId: string): boolean {
  const shown = demo ? liveInChat(conversationId) : undefined;
  return talking(conversationId) || (!!shown && demoHere(shown));
}

const LEAVE_CLASS = cellClass({ id: CALL_CELL, icon: 'phone-disconnect', label: 'End voice', tone: 'danger', class: 'call-cell call-leave' });
const START_CLASS = cellClass({ id: CALL_CELL, icon: 'phone', label: 'Call', class: 'call-cell call-start' });

/** Calls rebuilt (DESIGN §2.1): the cell while no call runs here – a tap opens the call sheet, whose main button starts the call. */
function CallStart(props: { chat: ConversationSummary }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" class={`icon-button ${START_CLASS}`} aria-label="Call" title="Call" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="phone" size={18} />
      </button>
      <CallSheet open={open} onClose={() => setOpen(false)} chat={props.chat} />
    </>
  );
}

/** The cell while this device talks here: End (the look of a danger cell) and the call card in this chat's column. */
function CallLeave(props: { chat: ConversationSummary }) {
  const button = useRef<HTMLButtonElement>(null);
  const end = () => hangUp(props.chat.id, liveInChat(props.chat.id)?.callId);
  const endLabel = props.chat.settings.room ? 'Leave meeting' : 'End voice';
  return (
    <>
      <button ref={button} type="button" class={`icon-button ${LEAVE_CLASS}`} aria-label={endLabel} title={endLabel} onClick={end}>
        <Icon name="phone-disconnect" size={18} />
      </button>
      {!props.chat.settings.room && <CallCard chat={props.chat} anchor={button} onHangUp={end} />} {/* 3.1.184: a room's meeting has its screen and bar */}
    </>
  );
}

/** The header's call cell: Call → End in the same box (busy while it starts); Answer / Join while this chat's call rings or runs elsewhere. */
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
  // A chat with a standing voice room is joined directly, without opening the ringing call sheet.
  const group = joinsDirectly(chat);
  if (!live && !busy && !group) return { id: CALL_CELL, slot: <CallStart chat={chat} /> };
  const start = () => {
    setBusy(true);
    // 3.1.184: a room's call is a meeting – joining it goes to its own screen (meeting/MeetingView.tsx)
    if (chat.settings.room && live?.state !== 'ringing') navigate({ view: 'meeting', chat: chat.id });
    const started = live?.state === 'ringing' ? answerCall(chat.id, live.callId) : joinRoom(chat.id, live?.callId);
    void started.catch((error: unknown) => toastError(error)).finally(() => setBusy(false));
  };
  const label = live ? (live.state === 'ringing' ? 'Answer' : 'Join') : group ? 'Join' : 'Call';
  return { id: CALL_CELL, icon: 'phone', label, busy, class: 'call-cell call-start', onClick: start };
}
