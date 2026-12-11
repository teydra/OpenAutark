// Calls rebuilt (REVIEW 07.12.2026 U-1): an address must never open the microphone by itself. The Android app's Accept
// opens #/chat/<id>?answer=<callId>&autoAudio=1, but anything can open such an address (a link, a bookmark, a page). So the
// page answers only when both hold: the app, asked over its own port ({t:'call.accepted'} → {t:'call.accepted', callId}),
// says that this call is the one whose Accept was tapped, and the call still rings. A browser has no port, and an older app
// does not answer: there the address only opens the chat, whose incoming card has its own Accept.
// While the page asks, the ring is taken: the call row stays 'ringing' until the voice stands, and the page must not show
// its own ring card, line or tone over the call the person just accepted (10.12.2026).
// Owns: that check, its two waits and the set of taken rings. Never: starts audio (calls/CallPill.tsx takeAnswer does) or keeps the answer.

import { signal, type ReadonlySignal } from '@preact/signals';
import { onNative, sendNative } from '../pwa/native-port.ts';

/** How long the app's port and its answer may take (a cold start hands the port at page load). */
export const APP_WAIT_MS = 8000;
/** How long the ring may take to show in the call list after a cold start; the app ends its call after 30 s. */
export const RING_WAIT_MS = 15_000;

export interface RingFacts { callId: string; state: string; until?: number }

/** The app says the person accepted exactly this call on this phone. False without an app, on silence, or for another call. */
export function appAccepted(callId: string, waitMs: number = APP_WAIT_MS): Promise<boolean> {
  return new Promise((resolve) => {
    const offs: Array<() => void> = [];
    const finish = (value: boolean) => {
      clearTimeout(timer);
      for (const off of offs.splice(0)) off();
      resolve(value);
    };
    const timer = setTimeout(() => finish(false), waitMs);
    offs.push(onNative('call.accepted', (msg) => finish(msg.callId === callId)));
    offs.push(onNative('port', () => { sendNative({ t: 'call.accepted' }); })); // at once when the port is here, else when it comes
  });
}

/** The call rings now. Waits for it to show in the list (empty until the runtime answered); false once it is anything else. */
export function stillRinging(callId: string, calls: ReadonlySignal<readonly RingFacts[]>, waitMs: number = RING_WAIT_MS): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    let off: (() => void) | undefined;
    const finish = (value: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      off?.();
      resolve(value);
    };
    const timer = setTimeout(() => finish(false), waitMs);
    off = calls.subscribe((list) => {
      const call = list.find((one) => one.callId === callId);
      if (call) finish(call.state === 'ringing' && (call.until ?? 0) > Date.now());
    });
    if (done) off();
  });
}

/** Rings the page is answering (the Android app's Accept): the PC lists them as ringing until the voice stands. */
const takenRings = signal<ReadonlySet<string>>(new Set());

/** The page is answering this ring already: it shows no card, line or tone for it. */
export function isTaken(callId: string): boolean {
  return takenRings.value.has(callId);
}

function setTaken(callId: string, on: boolean): void {
  const next = new Set(takenRings.peek());
  if (on) next.add(callId); else next.delete(callId);
  takenRings.value = next;
}

/** Both: the app accepted this call, and it still rings. The ring counts as taken while this asks and stays taken on a yes. */
export async function mayAnswer(callId: string, calls: ReadonlySignal<readonly RingFacts[]>, waits: { app?: number; ring?: number } = {}): Promise<boolean> {
  setTaken(callId, true);
  const yes = await appAccepted(callId, waits.app) && await stillRinging(callId, calls, waits.ring);
  if (!yes) setTaken(callId, false); // a bare address, or another phone's accept: its ring card shows as before
  return yes;
}

/**
 * Answers a taken ring (CallPill.tsx takeAnswer, after mayAnswer said yes). When the answer did not get this page into the
 * call – a refused microphone, a voice that would not open (answerCall says why in its own line) – the ring is given
 * back, so its card shows again and one tap tries again while it still rings (review of #598, 11.12.2026).
 */
export async function answerTaken(callId: string, answer: () => Promise<void>, inCall: () => boolean): Promise<void> {
  await answer().catch(() => undefined);
  if (!inCall()) setTaken(callId, false);
}
