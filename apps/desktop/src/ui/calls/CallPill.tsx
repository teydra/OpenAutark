// Calls rebuilt (DESIGN 07.12.2026 §2.4, owner: "the call stays with me while I look at other things"): the call layer of
// every window. While this device talks in a call whose live state is known: on the phone the in-call screen (InCall.tsx)
// fills the screen over the stack; ▾ or the phone's Back shrinks it to a green pill ("● 3:12 Ava") that every screen shows –
// in its own row under the top row (CallPillRow, placed by MobileShell.tsx), so it covers none of the row's cells. On a PC
// it is the global call bar (calls v3): the in-call panel, or shrunk the pill with Mute and End (a red screen or camera dot
// while this device shows one; this layer also answers the agents' looks at it, chat/call/share-link.ts). A tap on the pill brings
// the screen back; a call that starts opens it once by itself. Of two conversations the bar shows the one that listens.
// A ring accepted in the Android app's own call screen arrives as #/chat/<id>?answer=<callId>&autoAudio=1 and is answered
// here – only after the app confirms that Accept and while the call still rings (accepted-call.ts).
// 3.1.184 (owner 10.12.2026): a room's call is a meeting with its own screen (meeting/MeetingView.tsx) – never the in-call
// screen or panel; elsewhere the pill leads back to it, and on the meeting and the room's chat nothing shows here.
// Owns: the full screen / pill switch, answering an accepted ring. Never: starts or ends audio (CallHeader.tsx hangUp), changes the call.

import { useEffect } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import type { CallLiveState } from '../../shared/model/call-live.ts';
import { addBackLayer } from '../lib/back-layers.ts';
import { conversationMap, isMobile, shownConversationId } from '../lib/store.ts';
import { isRoom, openMeeting } from '../meeting/open-meeting.ts';
import { callMuted, setCallMuted } from '../chat/call/mute.ts';
import { Icon } from '../lib/ui.tsx';
import { answerCall, hangUp, talking } from '../chat/call/CallHeader.tsx';
import { answerRequest, navigate, type AnswerRequest } from '../lib/router.ts';
import { voiceSessions } from '../lib/shell-state.ts';
import { realtimeChat } from '../chat/call/realtime-call.ts';
import { callShare } from '../chat/call/call-view.ts';
import { watchShare } from '../chat/call/share-link.ts';
import { demo, demoHere, inCallOpen, liveStates, rings, watchLive } from './call-live-store.ts';
import { answerTaken, mayAnswer } from './accepted-call.ts';
import { InCall, useNow } from './InCall.tsx';
import { pillLine } from './in-call-model.ts';

/** The call this device is in (the demo's call counts), if its live state is known; of two, the one it listens in. */
export function myCall(): CallLiveState | undefined {
  const mine = liveStates.value.filter((state) => state.state === 'running' && (demo ? demoHere(state) : talking(state.conversationId)));
  const listens = realtimeChat.value ?? voiceSessions.value.find((chat) => chat.listening)?.conversationId;
  return mine.find((state) => state.conversationId === listens) ?? mine[0];
}

const seen = new Set<string>();

/** The call layer: the full in-call screen or panel, or the pill. */
export function CallLayer() {
  useEffect(() => watchLive(), []); // the live states, for every screen of this window
  useEffect(() => watchShare(), []); // what this window shows in its call, wherever the person looks meanwhile
  const ask = answerRequest.value;
  useEffect(() => { if (ask) { answerRequest.value = null; takeAnswer(ask); } }, [ask]);
  const state = myCall();
  const mobile = isMobile.value;
  const callId = state?.callId;
  const room = !!state && isRoom(state.conversationId); // a room's call has no in-call screen: its meeting screen is the page
  // a call that starts opens its screen once; after ▾ it stays a pill until tapped
  useEffect(() => {
    if (!callId || room || seen.has(callId)) return;
    seen.add(callId);
    inCallOpen.value = callId;
  }, [callId, room]);
  const open = !!state && !room && inCallOpen.value === state.callId;
  useEffect(() => {
    if (!open) return;
    return addBackLayer({ open: () => inCallOpen.peek() !== null, close: () => { inCallOpen.value = null; } });
  }, [open]);
  if (!state) return null;
  if (isRoom(state.conversationId)) {
    // the phone's pill is CallPillRow's; the meeting screen and the room's chat (MeetingBar) already say it
    if (mobile || shownConversationId.value === state.conversationId) return null;
    return createPortal(<div class="global-call-bar"><CallPill state={state} onOpen={() => openMeeting(state.conversationId)} /></div>, document.body);
  }
  const minimize = () => { inCallOpen.value = null; };
  if (mobile && !open) return null;
  return createPortal(
    mobile
      ? <div class="in-call-layer"><InCall state={state} layout="phone" onMinimize={minimize} onHangUp={() => hangUp(state.conversationId, state.callId)} /></div>
      : <div class="global-call-bar">
          {open && <div class="global-call-panel"><InCall state={state} layout="panel" onMinimize={minimize} onHangUp={() => hangUp(state.conversationId, state.callId)} /></div>}
          {!open && <CallPill state={state} onOpen={() => { inCallOpen.value = state.callId; }} />}
        </div>,
    document.body,
  );
}

/**
 * P3 Android: the address ?answer=<callId>&autoAudio=1 (lib/router.ts) opens the call's chat. It is answered at once only
 * when the Android app confirms that its Accept was tapped for this call and the call still rings (accepted-call.ts,
 * REVIEW U-1) – the app ends its call after 30 s when the page's voice has not started. Everywhere else the chat shows the
 * incoming card and the person taps there. The demo answers nothing and notes what it would have answered, for the tests.
 */
export function takeAnswer(ask: AnswerRequest): void {
  navigate({ view: 'chat', id: ask.conversationId }, { replace: true });
  if (!ask.autoAudio) return;
  void mayAnswer(ask.callId, rings).then((yes) => {
    if (!yes || talking(ask.conversationId)) return;
    if (demo) { document.documentElement.dataset.demoAnswer = JSON.stringify(ask); return; }
    void answerTaken(ask.callId, () => answerCall(ask.conversationId, ask.callId), () => talking(ask.conversationId));
  });
}

/** The pill's row under the phone's top row while the call screen is shrunk (MobileShell.tsx places it). */
export function CallPillRow() {
  const state = isMobile.value ? myCall() : undefined;
  if (!state) return null;
  const id = state.conversationId;
  if (isRoom(id)) return shownConversationId.value === id ? null : <div class="call-pill-row"><CallPill state={state} onOpen={() => openMeeting(id)} /></div>;
  if (inCallOpen.value === state.callId) return null; // the Calls page shows the running call itself
  return <div class="call-pill-row"><CallPill state={state} onOpen={() => { inCallOpen.value = state.callId; }} /></div>;
}

/** "● 3:12 Ava" – the running call, one tap away from every screen. */
export function CallPill(props: { state: CallLiveState; onOpen(): void }) {
  const now = useNow();
  const stopped = !!props.state.stop;
  const muted = callMuted.value;
  const chat = conversationMap.value.get(props.state.conversationId);
  const shown = callShare.value?.conversationId === props.state.conversationId ? callShare.value.kind : undefined;
  const meeting = isRoom(props.state.conversationId);
  return (
    <div class="call-pill-controls"><button type="button" class={`call-pill${stopped ? ' stopped' : ''}`} aria-label={`Back to the ${meeting ? 'meeting' : 'call'}${stopped ? ' (work stopped)' : ''}${shown ? ` (sharing your ${shown})` : ''}`} onClick={props.onOpen}>
      <span class="call-pill-dot" aria-hidden="true" />
      <span class="tabular">{pillLine(props.state, now)}</span>
      {shown && <span class="call-pill-share" title={`Sharing your ${shown}`}><Icon name={shown === 'screen' ? 'monitor' : 'camera'} size={12} /></span>}
      {chat?.settings.room && !!chat.unread && <span>{chat.unread} unread</span>}
      {stopped && <><Icon name="stop" size={12} /><span>Stopped</span></>}
    </button>
    <button type="button" class="icon-button" aria-label={muted ? 'Unmute' : 'Mute'} aria-pressed={muted} onClick={() => setCallMuted(!muted)}><Icon name="microphone" size={18} /></button>
    <button type="button" class="icon-button" aria-label={meeting ? 'Leave meeting' : 'End call'} onClick={() => hangUp(props.state.conversationId, props.state.callId)}><Icon name="phone-disconnect" size={18} /></button></div>
  );
}
