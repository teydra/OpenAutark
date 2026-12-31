// Owns: the global call panel, pill and accepted-ring handoff. Never: starts audio itself.
// A call opens once, then shrinks to a pill. A meeting has its own page and chat bar.
// On mobile the pill lives in the header row, not in the full-screen portal.
import { computed } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import type { CallLiveState } from '../../shared/model/call-live.ts';
import { isMeeting } from '../../shared/model/meeting.ts';
import { addBackLayer } from '../lib/back-layers.ts';
import { conversationMap, isMobile, shownConversationId } from '../lib/store.ts';
import { isRoom, openMeeting } from '../meeting/open-meeting.ts';
import { callMuted, setCallMuted } from '../chat/call/mute.ts';
import { quietHere } from '../chat/call/quiet-state.ts';
import { Icon } from '../lib/ui.tsx';
import { answerIncoming, callable, hangUp, inCallHere } from '../chat/call/CallHeader.tsx';
import { answerRequest, callLink, callRequest, navigate, route, type AnswerRequest, type CallRequest } from '../lib/router.ts';
import { voiceSessions } from '../lib/shell-state.ts';
import { realtimeChat } from '../chat/call/realtime-call.ts';
import { callShare, callShares } from '../chat/call/call-view.ts';
import { watchShare } from '../chat/call/share-link.ts';
import { demo, inCallOpen, liveStates, rings, watchLive } from './call-live-store.ts';
import { mayAnswer, openedCallLeft, settled, takeRing } from './accepted-call.ts';
import { InCall, useNow } from './InCall.tsx';
import { pillLine } from './in-call-model.ts';

/** The call this device is in (the demo's call counts), if its live state is known; of two, the one it listens in. */
const myCall = computed(() => {
  const mine = liveStates.value.filter((state) => state.state === 'running' && inCallHere(state.conversationId, state));
  const listens = realtimeChat.value ?? voiceSessions.value.find((chat) => chat.listening)?.conversationId;
  const state = mine.find((one) => one.conversationId === listens) ?? mine[0];
  const room = !!state && isRoom(state.conversationId);
  const open = !!state && !room && inCallOpen.value === state.callId;
  const pill = !open && state && !(room && shownConversationId.value === state.conversationId) ? state : undefined;
  return { state, room, open, pill };
});

function minimize() { inCallOpen.value = null; }

const seen = new Set<string>();

/** The call layer: the full in-call screen or panel, or the pill. */
export function CallLayer() {
  useEffect(() => watchLive(), []); // the live states, for every screen of this window
  useEffect(() => watchShare(), []); // what this window shows in its call, wherever the person looks meanwhile
  const ask = answerRequest.value;
  useEffect(() => { if (ask) { answerRequest.value = null; takeAnswer(ask); } }, [ask]);
  const link = callLink.value;
  useEffect(() => { if (link) void takeCallLink(link); }, [link]);
  const { state, room, open, pill } = myCall.value;
  const callId = state?.callId;
  // a call that starts opens its screen once; after ▾ it stays a pill until tapped
  useEffect(() => {
    for (const id of seen) if (!liveStates.peek().some((live) => live.callId === id)) seen.delete(id);
    if (!callId || room || seen.has(callId)) return;
    seen.add(callId);
    inCallOpen.value = callId;
  }, [callId, room]);
  useEffect(() => {
    if (open) return addBackLayer({ open: () => inCallOpen.peek() !== null, close: minimize });
  }, [open]);
  const mobile = isMobile.value;
  if (!state || (!open && (mobile || !pill))) return null;
  const panel = open && <InCall state={state} layout={mobile ? 'phone' : 'panel'} onMinimize={minimize} onHangUp={() => hangUp(state.conversationId, state.callId)} />;
  return createPortal(
    mobile ? <div class="in-call-layer">{panel}</div>
      : <div class="global-call-bar">{pill ? <CallPill state={pill} /> : <div class="global-call-panel">{panel}</div>}</div>,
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
  void takeRing(ask.callId, async () => {
    if (!await mayAnswer(ask.callId, rings)) return false;
    if (demo) document.documentElement.dataset.demoAnswer = JSON.stringify(ask);
    return answerIncoming(ask.conversationId, ask.callId);
  });
}

/**
 * The address ?call=1 or ?spoken=<chatRef> (lib/router.ts) opened this chat. Its call starts when the Android app opened it itself, and only while the
 * chat is still the one shown and nothing ended it (callLink is cleared then). A page that has only just started waits for the chat
 * and for what this phone may do: the chat's call cell drops a call that may not start (7.1.28). Nothing starts once the bubble gave up.
 */
export async function takeCallLink(link: CallRequest): Promise<void> {
  const { conversationId: chatId, chatRef } = link;
  const left = await openedCallLeft(chatId, undefined, undefined, chatRef);
  const ready = () => {
    const at = route.value;
    if (callLink.value !== link || at.view !== 'chat' || at.id !== chatId) return false;
    const chat = conversationMap.value.get(chatId);
    return (!!chat && callable(chat)) || undefined;
  };
  const start = left > 0 && await settled(ready, left);
  if (callLink.peek() !== link) return;
  callLink.value = null;
  if (start) callRequest.value = link;
}

/** The pill's row under the phone's top row while the call screen is shrunk (MobileShell.tsx places it). */
export function CallPillRow() {
  const pill = isMobile.value && myCall.value.pill;
  return pill ? <div class="call-pill-row"><CallPill state={pill} /></div> : null;
}

function CallPill(props: { state: CallLiveState }) {
  const now = useNow();
  const muted = callMuted.value;
  const chat = conversationMap.value.get(props.state.conversationId);
  const shown = callShare.value?.conversationId === props.state.conversationId ? (callShares.value.length > 1 ? 'screen and camera' : callShare.value.kind) : undefined;
  const meeting = !!chat && isMeeting(chat.settings);
  const open = () => {
    if (meeting) openMeeting(props.state.conversationId);
    else inCallOpen.value = props.state.callId;
  };
  return (
    <div class="call-pill-controls"><button type="button" class="call-pill" aria-label={`Back to the ${meeting ? 'meeting' : 'call'}${shown ? ` (sharing your ${shown})` : ''}`} onClick={open}>
      <span class="call-pill-dot" aria-hidden="true" />
      <span class="tabular">{pillLine(props.state, now)}</span>
      {shown && <span class="call-pill-share" title={`Sharing your ${shown}`}><Icon name={shown === 'camera' ? 'camera' : 'monitor'} size={12} /></span>}
      {meeting && !!chat?.unread && <span>{chat.unread} unread</span>}
    </button>
    {!quietHere(props.state.conversationId) && <button type="button" class="icon-button" aria-label={muted ? 'Unmute' : 'Mute'} aria-pressed={muted} onClick={() => setCallMuted(!muted)}><Icon name="microphone" size={18} /></button>}
    <button type="button" class="icon-button" aria-label={meeting ? 'Leave meeting' : 'End call'} onClick={() => hangUp(props.state.conversationId, props.state.callId)}><Icon name="phone-disconnect" size={18} /></button></div>
  );
}
