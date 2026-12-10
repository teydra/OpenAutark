// B-081: an agent's call and a call on another device in the status line (shell/StatusLine.tsx registers it; an overlay
// line – nothing in the frame moves). One signal fed by the 'calls.live' event (topic chats) and loaded again after every
// (re)connect – no polling –, and a pure provider:
//   ringing:  "<Agent> calls · AI voice (machine-generated) · <why>"  [Accept] (opens the chat and answers, CallHeader.tsx answerCall) [Decline]
//   running elsewhere (not talking on this device): "Call on <device> · <name>: <last line>"  [Join] [Move call here]
//   (owner 19.11.2026: Join brings this device in beside the others – CallHeader.tsx answerCall with join – and opens the
//   call's chat first when another one is open, so its call card shows; calls v3: Move only where LiveCall.move says so)
//   Team-Call 21.11.2026 – another person's call (LiveCall.others): "Call with <who is in> · <name>: <last line>"  [Join]
// While a call rings here a ring tone plays: the calm chime (shared/model/ringtone.ts) looped on the audio timeline for the
// ring's remaining time (no JS interval); it stops when the ring leaves the list or this device talks in that chat. The
// only timer is one armed for the ring's end, so the line goes even before the runtime's next list.
// It rings whatever the chat's notification level says: the call is the agent's own decision.
// Team-Call 21.11.2026: registering also starts people audio (people-call.ts watchPeopleAudio) for the calls this window talks in.
// 04.12.2026: the chat on screen is shownConversationId – an open task's room counts as open like any chat.
// Owns: that signal, the provider, the tone. Never: decides a call's state (runtime/calls/ring.ts) or starts audio input.

import { iosStoreTextOnly } from '../../lib/store-text-only.ts';
import { effect, signal } from '@preact/signals';
import { AI_VOICE_NOTICE, type LiveCall } from '../../../shared/model/call.ts';
import { CHIME_RATE, renderChime, ringGain } from '../../../shared/model/ringtone.ts';
import { navigate } from '../../lib/router.ts';
import { rpc } from '../../lib/rpc.ts';
import { liveList } from '../../lib/use-load.ts';
import { shownConversationId } from '../../lib/store.ts';
import { toastError } from '../../lib/toasts.ts';
import { onNative } from '../../pwa/native-port.ts';
import { watchPeopleAudio } from './people-call.ts';
import { NOTICE_PRIORITY, registerNotice, type Notice, type NoticeAction } from '../../shell/notices.ts';

/** The ringing and running calls of the person (empty until the runtime answered): a liveList (lib/use-load.ts) – the 'calls.live' event carries the whole list. */
const callList = liveList<'calls.live', LiveCall>({ method: 'calls.live', read: (answer) => answer.calls, replace: ['calls.live'] });
export const liveCalls = callList.items;
/** Bumped when a ring's time is over (one armed timer), so the providers read the clock again. */
const ringClock = signal(0);

/** The rings the Android app shows itself ({t:'call.native', ids}): its own card, notice and tone. */
const nativeRings = signal<ReadonlySet<string>>(new Set());
onNative('call.native', (msg) => { nativeRings.value = new Set(Array.isArray(msg.ids) ? msg.ids.filter((id): id is string => typeof id === 'string') : []); });

/** Rings this page is taking (an Accept here, or the app's accept address). The PC still lists one as ringing until the voice
 *  stands, some seconds later: without this the ring card came back over the call just accepted (10.12.2026). */
const takenRings = signal<ReadonlySet<string>>(new Set());

/** Marks `callId` as taken; the returned function gives it back (the answer did not happen: the ring shows again). */
export function takeRing(callId: string): () => void {
  takenRings.value = new Set(takenRings.peek()).add(callId);
  return () => { takenRings.value = new Set([...takenRings.peek()].filter((id) => id !== callId)); };
}

/** The rings this page presents (card, line, tone): all but those the app owns – never by the app's mere version – and
 *  those this page is taking already. */
export function pageRings<T extends { callId: string }>(calls: readonly T[]): T[] {
  return calls.filter((call) => !nativeRings.value.has(call.callId) && !takenRings.value.has(call.callId));
}

export interface CallNoticeContext { now: number; open: string | null; talking(conversationId: string): boolean }
export interface CallNoticeActions { move(conversationId: string, callId: string): unknown; answer(conversationId: string, callId: string, join?: boolean): unknown; decline(callId: string): unknown; open(conversationId: string): void }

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
 * The status line's call lines: a ring with Accept / Decline, a call on another device with Join – and Move call here only
 * when the runtime says this person may move it (LiveCall.move, calls v3: the holder's own person; anyone else joins).
 */
export function callNotices(calls: readonly LiveCall[], context: CallNoticeContext, actions: CallNoticeActions): Notice[] {
  const ringing = pageRings(ringingHere(calls, context)).map((call): Notice => ({
    id: `ring:${call.callId}`, tone: 'info', text: `${call.agentName ?? 'An agent'} calls · ${AI_VOICE_NOTICE}${call.why ? ` · ${clip(call.why, 120)}` : ''}`, priority: NOTICE_PRIORITY.ring,
    actions: [
      { label: 'Accept', primary: true, run: () => { if (context.open !== call.conversationId) actions.open(call.conversationId); return actions.answer(call.conversationId, call.callId); } },
      { label: 'Decline', run: () => actions.decline(call.callId) },
    ],
  }));
  const elsewhere = calls.filter((call) => call.state === 'running' && !context.talking(call.conversationId)).map((call): Notice => {
    const take: NoticeAction = { label: 'Move call here', run: () => actions.move(call.conversationId, call.callId) };
    const join: NoticeAction = { label: 'Join', run: () => { if (context.open !== call.conversationId) actions.open(call.conversationId); return actions.answer(call.conversationId, call.callId, true); } };
    const last = call.last ? ` · ${call.last.name}: ${clip(call.last.text, 90)}` : '';
    // Team-Call: another person's call – this device joins them, it takes nobody's place
    const text = call.others ? `Call with ${call.device ?? 'someone'}${last}` : `Call on ${call.device ?? 'another device'}${last}`;
    return {
      id: `call-on:${call.callId}`, tone: 'info', text, detail: call.last?.text, priority: NOTICE_PRIORITY.call,
      actions: [{ ...join, primary: true }, ...(call.move ? [take] : [])],
    };
  });
  return [...ringing, ...elsewhere];
}

// ------------------------------------------------------------------ the ring tone

let tone: { context: AudioContext; until: number; volume: number | undefined } | null = null;
/** The page's share of the chime's level: a PC speaker is near the ear, the phone's ring stream is not. */
const PAGE_GAIN = 0.5;

/** The calm ring tone (shared/model/ringtone.ts – the same notes the Android app plays), looped until `until` at the agent's volume. */
function playTone(until: number, volume: number | undefined): void {
  if (tone?.until === until && tone.volume === volume) return;
  stopTone();
  const seconds = (until - Date.now()) / 1000;
  if (seconds <= 0 || typeof AudioContext === 'undefined' || volume === 0) return;
  try {
    const context = new AudioContext();
    void context.resume?.().catch(() => undefined);
    const samples = renderChime(CHIME_RATE);
    const buffer = context.createBuffer(1, samples.length, CHIME_RATE);
    buffer.copyToChannel(samples, 0);
    const gain = context.createGain();
    gain.gain.value = PAGE_GAIN * ringGain(volume);
    gain.connect(context.destination);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.connect(gain);
    const start = context.currentTime + 0.05;
    source.start(start);
    source.stop(start + seconds);
    tone = { context, until, volume };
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
    const ringing = pageRings(ringingHere(liveCalls.value, { now: Date.now(), talking }));
    if (armed !== undefined) clearTimeout(armed);
    armed = undefined;
    if (!ringing.length) { stopTone(); return; }
    const loud = ringing.filter(ringsAloud);
    if (loud.length) playTone(Math.max(...loud.map((call) => call.until ?? 0)), Math.max(...loud.map((call) => call.volume ?? 100))); else stopTone();
    armed = setTimeout(() => { armed = undefined; ringClock.value += 1; }, Math.max(0, Math.min(...ringing.map((call) => call.until ?? 0)) - Date.now()) + 50);
  });
}

/** Registers the provider (once per app start); `answer` and `talking` come from the chat header (CallHeader.tsx). */
export function registerCallNotices(header: { answer: CallNoticeActions['answer']; move: CallNoticeActions['move']; talking: CallNoticeContext['talking'] }): () => void {
  if (iosStoreTextOnly()) return () => {};
  watchCalls(header.talking);
  watchPeopleAudio(liveCalls, header.talking); // Team-Call: people in a call hear each other in every view
  const actions: CallNoticeActions = {
    answer: header.answer,
    move: header.move,
    decline: (callId) => rpc.call('calls.decline', { callId }).catch((error: unknown) => toastError(error, 'Call not declined')),
    open: (conversationId) => navigate({ view: 'chat', id: conversationId }),
  };
  return registerNotice(() => {
    void ringClock.value;
    return callNotices(liveCalls.value, { now: Date.now(), open: shownConversationId.value, talking: header.talking }, actions);
  });
}
