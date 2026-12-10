// B-081: an agent's call and a call on another device in the status line (shell/StatusLine.tsx registers it; an overlay
// line – nothing in the frame moves). One signal fed by the 'calls.live' event (topic chats) and loaded again after every
// (re)connect – no polling –, and a pure provider:
//   ringing:  "<Agent> calls · AI voice (machine-generated) · <why>"  [Accept] (opens the chat and answers, CallHeader.tsx answerCall) [Decline]
//   running elsewhere (not talking on this device): "Sound on <device> · <name>: <last line>"  [Join]
//   (owner 19.11.2026: Join brings this device in – CallHeader.tsx answerCall with join – and opens the call's chat first
//   when another one is open, so its call card shows; 3.1.182: Join is the only button – the person's own join brings
//   the call's voice here, runtime/calls/call-attach.ts, and the device it left shows this line again)
//   Team-Call 21.11.2026 – another person's call (LiveCall.others): "Call with <who is in> · <name>: <last line>"  [Join]
// While a call rings here a ring tone plays: one WebAudio two-tone pattern scheduled once on the audio timeline for the
// ring's remaining time (no JS interval); it stops when the ring leaves the list or this device talks in that chat. The
// only timer is one armed for the ring's end, so the line goes even before the runtime's next list.
// It rings whatever the chat's notification level says: the call is the agent's own decision.
// Team-Call 21.11.2026: registering also starts people audio (people-call.ts watchPeopleAudio) for the calls this window talks in.
// 04.12.2026: the chat on screen is shownConversationId – an open task's room counts as open like any chat.
// Owns: that signal, the provider, the tone. Never: decides a call's state (runtime/calls/ring.ts) or starts audio input.

import { iosStoreTextOnly } from '../../lib/store-text-only.ts';
import { effect, signal } from '@preact/signals';
import { AI_VOICE_NOTICE, type LiveCall } from '../../../shared/model/call.ts';
import { navigate, route } from '../../lib/router.ts';
import { rpc } from '../../lib/rpc.ts';
import { liveList } from '../../lib/use-load.ts';
import { conversationMap, shownConversationId } from '../../lib/store.ts';
import { toastError } from '../../lib/toasts.ts';
import { watchPeopleAudio } from './people-call.ts';
import { NOTICE_PRIORITY, registerNotice, type Notice, type NoticeAction } from '../../shell/notices.ts';

/** The ringing and running calls of the person (empty until the runtime answered): a liveList (lib/use-load.ts) – the 'calls.live' event carries the whole list. */
const callList = liveList<'calls.live', LiveCall>({ method: 'calls.live', read: (answer) => answer.calls, replace: ['calls.live'] });
export const liveCalls = callList.items;
/** Bumped when a ring's time is over (one armed timer), so the providers read the clock again. */
const ringClock = signal(0);

export interface CallNoticeContext { now: number; open: string | null; talking(conversationId: string): boolean; meeting?: string }
export interface CallNoticeActions { answer(conversationId: string, callId: string, join?: boolean): unknown; decline(callId: string): unknown; open(conversationId: string): void }

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** The calls that ring on this device now (not where it already talks in that chat). */
export function ringingHere(calls: readonly LiveCall[], context: Pick<CallNoticeContext, 'now' | 'talking'>): LiveCall[] {
  return calls.filter((call) => call.state === 'ringing' && (call.until ?? 0) > context.now && !context.talking(call.conversationId));
}

/**
 * Calls rebuilt (DESIGN 07.12.2026 §2.5): a ring plays its tone only when its alert is 'sound' – a display-only ring
 * (RingPolicy at night, or the device set to "Display only") shows the same line without any sound. A ring without an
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
  const elsewhere = calls.filter((call) => call.state === 'running' && !context.talking(call.conversationId) && call.conversationId !== context.meeting).map((call): Notice => {
    const join: NoticeAction = { label: 'Join', run: () => { if (context.open !== call.conversationId) actions.open(call.conversationId); return actions.answer(call.conversationId, call.callId, true); } };
    const last = call.last ? ` · ${call.last.name}: ${clip(call.last.text, 90)}` : '';
    // Team-Call: another person's call – this device joins them, it takes nobody's place
    const text = call.others ? `Call with ${call.device ?? 'someone'}${last}` : `Sound on ${call.soundOn ?? call.device ?? 'another device'}${last}`;
    return {
      id: `call-on:${call.callId}`, tone: 'info', text, detail: call.last?.text, priority: NOTICE_PRIORITY.call,
      actions: [{ ...join, primary: true }],
    };
  });
  return [...ringing, ...elsewhere];
}

// ------------------------------------------------------------------ the ring tone

let tone: { context: AudioContext; until: number } | null = null;

/** One two-tone ring (440 + 480 Hz, two short bursts every 3 s) scheduled until `until` on the audio timeline. */
function playTone(until: number): void {
  if (tone?.until === until) return;
  stopTone();
  const seconds = (until - Date.now()) / 1000;
  if (seconds <= 0 || typeof AudioContext === 'undefined') return;
  try {
    const context = new AudioContext();
    void context.resume?.().catch(() => undefined);
    const gain = context.createGain();
    gain.gain.value = 0;
    gain.connect(context.destination);
    const start = context.currentTime + 0.05;
    const end = start + seconds;
    for (const frequency of [440, 480]) {
      const oscillator = context.createOscillator();
      oscillator.frequency.value = frequency;
      oscillator.connect(gain);
      oscillator.start(start);
      oscillator.stop(end);
    }
    for (let at = start; at < end; at += 3) {
      for (const [on, off] of [[0, 0.4], [0.6, 1]]) {
        if (at + on >= end) break;
        gain.gain.setTargetAtTime(0.08, at + on, 0.01);
        gain.gain.setTargetAtTime(0, Math.min(at + off, end), 0.01);
      }
    }
    tone = { context, until };
  } catch {
    tone = null; // no audio here: the line and the OS notice still ring
  }
}

function stopTone(): void {
  const playing = tone;
  tone = null;
  if (playing) void playing.context.close().catch(() => undefined);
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
    if (!ringing.length) { stopTone(); return; }
    const loud = ringing.filter(ringsAloud);
    if (loud.length) playTone(Math.max(...loud.map((call) => call.until ?? 0))); else stopTone();
    armed = setTimeout(() => { armed = undefined; ringClock.value += 1; }, Math.max(0, Math.min(...ringing.map((call) => call.until ?? 0)) - Date.now()) + 50);
  });
}

/** Registers the provider (once per app start); `answer` and `talking` come from the chat header (CallHeader.tsx). */
export function registerCallNotices(header: { answer: CallNoticeActions['answer']; talking: CallNoticeContext['talking'] }): () => void {
  if (iosStoreTextOnly()) return () => {};
  watchCalls(header.talking);
  watchPeopleAudio(liveCalls, header.talking); // Team-Call: people in a call hear each other in every view
  const actions: CallNoticeActions = {
    answer: header.answer,
    decline: (callId) => rpc.call('calls.decline', { callId }).catch((error: unknown) => toastError(error, 'Call not declined')),
    // 3.1.184: a room's call is a meeting with its own screen
    open: (conversationId) => navigate(conversationMap.value.get(conversationId)?.settings.room ? { view: 'meeting', chat: conversationId } : { view: 'chat', id: conversationId }),
  };
  return registerNotice(() => {
    void ringClock.value;
    const at = route.value;
    return callNotices(liveCalls.value, { now: Date.now(), open: shownConversationId.value, talking: header.talking, ...(at.view === 'meeting' && !at.messages ? { meeting: at.chat } : {}) }, actions);
  });
}
