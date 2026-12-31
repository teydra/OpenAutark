// Owns: the chat call cell, joining and leaving. Never: runs the audio loop.
// Call cell: answer a ring, join a group/meeting directly, or open the 1:1 call sheet.
// While talking, End stays in that cell. Only devices without live state need the floating chat card.
import { iosStoreTextOnly } from '../../lib/store-text-only.ts';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { ConversationSummary } from '../../../shared/model/chat.ts';
import { isMeeting } from '../../../shared/model/meeting.ts';
import type { HeaderCell } from '../../lib/header.tsx';
import { cellClass } from '../../lib/header-model.ts';
import { microphoneProblem } from '../../lib/dictation-notes.ts';
import { callRequest, navigate } from '../../lib/router.ts';
import { can } from '../../lib/session.ts';
import { toastError } from '../../lib/toasts.ts';
import { Icon } from '../../lib/ui.tsx';
import { conversationAvailable, stopVoice } from '../composer/voice.ts';
import { CallCard } from './CallCard.tsx';
import { answerRing, boundTalk, joinCall, startCall, type TalkDeps } from './call-start.ts';
import { takeRing } from '../../calls/accepted-call.ts';
import { joinsDirectly } from '../../calls/calls-list-model.ts';
import { CallSheet } from '../../calls/CallSheet.tsx';
import { callTap, joinRoomPath } from '../../calls/join-room.ts';
import { roomDoor, useRoomTopics } from '../../meeting/room-topics.ts';
import { conversationMap } from '../../lib/store.ts';
import { demo, demoHere, demoSeat, dropLive, liveInChat, startScoped } from '../../calls/call-live-store.ts';
import { offeredCalls } from './call-notices.ts';
import { callLinkLost } from './call-link.ts';
import { cameFrom, hungUpNow, justHungUp } from './call-origin.ts';
import { stopShare } from './call-view.ts';
import { inCall, leaveQuiet } from './quiet-here.ts';
import { stopRealtime, talking } from './realtime-call.ts';
import { startOnce } from './start-turn.ts';

export { talking };

/** The call cell's id (`.frame-header [data-cell="call"]`). */
export const CALL_CELL = 'call';

/** This chat may talk on this connection (no system chats). The iPhone Store build calls with a live voice only, so it needs no transcription. */
export function callable(chat: ConversationSummary): boolean {
  return !chat.settings.system && (iosStoreTextOnly() ? can('calls.start') && !microphoneProblem() : conversationAvailable());
}

// A join is not an answer: only a ring has to be held quiet while the microphone opens.
export function answerCall(conversationId: string, callId: string, join = false, deps?: TalkDeps): Promise<void> {
  if (join) return joinCall(conversationId, callId, deps).catch((error: unknown) => toastError(error, 'Call not joined'));
  return takeRing(callId, () => answerIncoming(conversationId, callId, deps));
}

/** The tap and a confirmed Android Accept both come here. False gives a failed answer back for another tap. */
export async function answerIncoming(conversationId: string, callId: string, deps?: TalkDeps): Promise<boolean> {
  if (demo || talking(conversationId)) return true;
  await answerRing(conversationId, callId, deps).catch((error: unknown) => toastError(error, 'Call not taken'));
  return talking(conversationId);
}

/** Join a running room beside its members, or start its first leg. */
export function joinRoom(conversationId: string, callId?: string, deps?: TalkDeps): Promise<void> {
  return joinRoomPath(conversationId, callId, {
    join: (id, call) => answerCall(id, call, true, deps),
    start: (id) => deps && !demo ? startCall(id, undefined, deps) : startScoped({ conversationId: id }).then(() => undefined),
  });
}

/** Calls rebuilt: Hang up on the in-call screen and the pill's screen – this device leaves the call (the demo's call is forgotten). */
export function hangUp(conversationId: string, callId?: string): void {
  stopShare(conversationId); // what this device shows ends with its call at the tap
  if (demo) {
    if (!callId) return;
    const chat = conversationMap.value.get(conversationId);
    if (chat && isMeeting(chat.settings)) demoSeat(callId, false); // a meeting goes on for the others
    else dropLive(callId);
    return;
  }
  hungUpNow(conversationId);
  stopRealtime(conversationId);
  void stopVoice(conversationId);
  leaveQuiet(conversationId);
}

/** This device is in the chat's call – it talks there or is in it quietly, or the demo shows a call in it. */
export function inCallHere(conversationId: string, shown = demo ? liveInChat(conversationId) : undefined): boolean {
  return inCall(conversationId) || (!!shown && demoHere(shown));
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
  const meeting = isMeeting(props.chat.settings);
  const endLabel = meeting ? 'Leave meeting' : 'End voice';
  return (
    <>
      <button ref={button} type="button" class={`icon-button ${LEAVE_CLASS}`} aria-label={endLabel} title={endLabel} onClick={end}>
        <Icon name="phone-disconnect" size={18} />
      </button>
      {!live && !meeting && <CallCard chat={props.chat} anchor={button} onHangUp={end} />} {/* 3.1.184: a meeting has its screen and bar */}
    </>
  );
}

/** The header's call cell: Call → End in the same box (busy while it starts); Answer / Join while this chat's call rings or runs elsewhere. */
export function useCallCell(chat: ConversationSummary): HeaderCell {
  const [busy, setBusy] = useState(false);
  const meeting = isMeeting(chat.settings);
  const current = () => {
    const offer = offeredCalls.value.find((call) => call.conversationId === chat.id && (call.state === 'running' || (call.until ?? 0) > Date.now()));
    if (offer || !meeting || callLinkLost.value) return offer;
    const local = liveInChat(chat.id);
    return local?.state === 'running' ? local : undefined;
  };
  const live = current();
  // A phone bubble's Call uses this same tap. Open the meeting to ask; approval never retries a tap.
  const review = meeting && (callLinkLost.value || (live?.state === 'running' && roomDoor(chat, live.callId, useRoomTopics()) !== 'Join'));
  const start = (chatRef?: string) => {
    if (review || (meeting && current()?.callId !== live?.callId)) { navigate({ view: 'meeting', chat: chat.id }); return; }
    setBusy(true);
    // A room's call is a meeting – joining it goes to its own screen (meeting/MeetingView.tsx)
    void startOnce(chat.id, () => {
      const deps = chatRef === undefined ? undefined : boundTalk(chat.id, chatRef);
      return callTap(chat, live, {
        answer: (id, call) => answerCall(id, call, false, deps),
        enter: (id, call) => joinRoom(id, call, deps),
        meeting: (id) => navigate({ view: 'meeting', chat: id }),
      });
    })
      .catch((error: unknown) => toastError(error)).finally(() => setBusy(false));
  };
  // The to-do button's Call, on the PC or in the Android app, opens this chat with its call asked for (lib/router.ts callRequest)
  const asked = callRequest.value;
  useEffect(() => {
    if (asked?.conversationId !== chat.id || callRequest.peek() !== asked) return;
    callRequest.value = null;
    if (!callable(chat) || inCall(chat.id)) return;
    if (asked.chatRef !== undefined && asked.chatRef !== chat.chatRef) {
      toastError(new Error('The chosen chat changed. Please ask again.'));
      return;
    }
    // Native call links do not carry the audience the user saw. Require a fresh tap here after sharing.
    if (chat.settings.roomPublished) return;
    cameFrom(chat.id, asked.chatRef === undefined ? 'bubble' : 'spoken');
    start(asked.chatRef);
  }, [asked, chat.id]);
  if (!callable(chat)) return { id: CALL_CELL, placeholder: true };
  if (inCallHere(chat.id)) return { id: CALL_CELL, slot: <CallLeave chat={chat} /> };
  // A chat with a standing voice room is joined directly, without opening the ringing call sheet.
  const group = joinsDirectly(chat);
  if (!live && !busy && !group) return { id: CALL_CELL, slot: <CallStart chat={chat} /> };
  const label = review ? 'Open meeting' : live ? (live.state === 'ringing' ? 'Answer' : 'Join') : group ? 'Join' : 'Call';
  return { id: CALL_CELL, icon: 'phone', label, busy, class: 'call-cell call-start', onClick: () => {
    if (live?.state !== 'ringing' && justHungUp(chat.id)) return; // End stood here a moment ago: a second tap on it starts no new call
    start();
  } };
}
