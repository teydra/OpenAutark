// Owns: the chat call cell, joining and leaving. Never: runs the audio loop.
// Call cell: answer a ring, join a group/meeting directly, or open the 1:1 call sheet.
// While talking, End stays in that cell. Only devices without live state need the floating chat card.
import { iosStoreTextOnly } from '../../lib/store-text-only.ts';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { ConversationSummary } from '../../../shared/model/chat.ts';
import type { HeaderCell } from '../../lib/header.tsx';
import { cellClass } from '../../lib/header-model.ts';
import { callRequest, navigate } from '../../lib/router.ts';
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
import { demo, demoHere, demoSeat, dropLive, liveInChat, startScoped } from '../../calls/call-live-store.ts';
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

/** Calls rebuilt: Hang up on the in-call screen and the pill's screen – this device leaves the call (the demo's call is forgotten). */
export function hangUp(conversationId: string, callId?: string): void {
  stopShare(conversationId); // what this device shows ends with its call at the tap
  if (demo) {
    if (!callId) return;
    if (conversationMap.value.get(conversationId)?.settings.room) demoSeat(callId, false); // a room's meeting goes on for the others
    else dropLive(callId);
    return;
  }
  if (realtimeChat.peek() === conversationId) stopRealtime();
  void stopVoice(conversationId);
}

/** This device is in the chat's call – it talks there, or the demo shows a call in it. */
export function inCallHere(conversationId: string, shown = demo ? liveInChat(conversationId) : undefined): boolean {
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
  const live = liveInChat(props.chat.id);
  const end = () => hangUp(props.chat.id, live?.callId);
  const endLabel = props.chat.settings.room ? 'Leave meeting' : 'End voice';
  return (
    <>
      <button ref={button} type="button" class={`icon-button ${LEAVE_CLASS}`} aria-label={endLabel} title={endLabel} onClick={end}>
        <Icon name="phone-disconnect" size={18} />
      </button>
      {!live && !props.chat.settings.room && <CallCard chat={props.chat} anchor={button} onHangUp={end} />} {/* 3.1.184: a room's meeting has its screen and bar */}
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
