// Calls rebuilt (DESIGN 07.12.2026 §2.4, owner: "the call stays with me while I look at other things"): the phone's call
// layer. While this device talks in a call whose live state is known, the in-call screen (InCall.tsx) fills the phone
// screen over the stack; ▾ or the phone's Back shrinks it to a green pill ("● 3:12 Ava") that every screen shows – in its own
// row under the top row (CallPillRow, placed by MobileShell.tsx), so it covers none of the row's cells – and a tap on the
// pill brings the screen back. A call that starts opens the screen once by itself. On a PC the
// call lives in its chat (the docked panel or the floating card, chat/call/CallCard.tsx) – this layer draws nothing there.
// A ring accepted in the Android app's own call screen arrives as #/chat/<id>?answer=<callId>&autoAudio=1 and is answered here at once.
// Owns: the phone's full screen / pill switch, answering an accepted ring. Never: starts or ends audio (CallHeader.tsx hangUp), changes the call.

import { useEffect } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import type { CallLiveState } from '../../shared/model/call-live.ts';
import { addBackLayer } from '../lib/back-layers.ts';
import { isMobile } from '../lib/store.ts';
import { Icon } from '../lib/ui.tsx';
import { answerCall, hangUp, talking } from '../chat/call/CallHeader.tsx';
import { answerRequest, navigate, type AnswerRequest } from '../lib/router.ts';
import { demo, inCallOpen, liveStates, watchLive } from './call-live-store.ts';
import { InCall, useNow } from './InCall.tsx';
import { pillLine } from './in-call-model.ts';

/** The call this device is in (the demo's call counts), if its live state is known. */
export function myCall(): CallLiveState | undefined {
  return liveStates.value.find((state) => state.state === 'running' && (!!demo || talking(state.conversationId)));
}

const seen = new Set<string>();

/** The phone's call layer: the full in-call screen, or the pill. */
export function CallLayer() {
  useEffect(() => watchLive(), []); // the live states, for every screen of this window
  const ask = answerRequest.value;
  useEffect(() => { if (ask) { answerRequest.value = null; takeAnswer(ask); } }, [ask]);
  const state = isMobile.value ? myCall() : undefined;
  const callId = state?.callId;
  // a call that starts opens its screen once; after ▾ it stays a pill until tapped
  useEffect(() => {
    if (!callId || seen.has(callId)) return;
    seen.add(callId);
    inCallOpen.value = callId;
  }, [callId]);
  const open = !!state && inCallOpen.value === state.callId;
  useEffect(() => {
    if (!open) return;
    return addBackLayer({ open: () => inCallOpen.peek() !== null, close: () => { inCallOpen.value = null; } });
  }, [open]);
  if (!state || !open) return null;
  const minimize = () => { inCallOpen.value = null; };
  return createPortal(
    <div class="in-call-layer"><InCall state={state} layout="phone" onMinimize={minimize} onHangUp={() => hangUp(state.conversationId, state.callId)} /></div>,
    document.body,
  );
}

/**
 * P3 Android: a ring accepted in the phone's own call screen (route ?answer=<callId>&autoAudio=1, lib/router.ts) is
 * answered at once – the app ends its call after 30 s when the page's voice has not started. The app already let the page
 * play audio without a tap (autoAudio); without that flag the answer goes the same way (the tap was the Accept).
 * The demo answers nothing and notes the request for the tests.
 */
export function takeAnswer(ask: AnswerRequest): void {
  if (demo) { document.documentElement.dataset.demoAnswer = JSON.stringify(ask); return; }
  navigate({ view: 'chat', id: ask.conversationId }, { replace: true });
  void answerCall(ask.conversationId, ask.callId);
}

/** The pill's row under the phone's top row while the call screen is shrunk (MobileShell.tsx places it). */
export function CallPillRow() {
  const state = isMobile.value ? myCall() : undefined;
  if (!state || inCallOpen.value === state.callId) return null;
  return <div class="call-pill-row"><CallPill state={state} onOpen={() => { inCallOpen.value = state.callId; }} /></div>;
}

/** "● 3:12 Ava" – the running call, one tap away from every screen. */
export function CallPill(props: { state: CallLiveState; onOpen(): void }) {
  const now = useNow();
  const stopped = !!props.state.stop;
  return (
    <button type="button" class={`call-pill${stopped ? ' stopped' : ''}`} aria-label={`Back to the call${stopped ? ' (work stopped)' : ''}`} onClick={props.onOpen}>
      <span class="call-pill-dot" aria-hidden="true" />
      <span class="tabular">{pillLine(props.state, now)}</span>
      {stopped && <><Icon name="stop" size={12} /><span>Stopped</span></>}
    </button>
  );
}
