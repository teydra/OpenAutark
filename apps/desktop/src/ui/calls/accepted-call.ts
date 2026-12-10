// Calls rebuilt (REVIEW 07.12.2026 U-1): an address must never open the microphone by itself. The Android app's Accept
// opens #/chat/<id>?answer=<callId>&autoAudio=1, but anything can open such an address (a link, a bookmark, a page). So the
// page answers only when both hold: the app, asked over its own port ({t:'call.accepted'} → {t:'call.accepted', callId}),
// says that this call is the one whose Accept was tapped, and the call still rings. A browser has no port, and an older app
// does not answer: there the address only opens the chat, whose incoming card has its own Accept.
// Which PC answers (21.1.69): only the PC that rang holds the call live – its agent speaks there, its call.say reaches it – and
// the phone's page is on whichever PC of the company came up first. So a ring from another PC is answered after the app moved
// the page there (atRingingPc: {t:'call.pc', pc} → the same once it did, or gave up).
// Owns: those checks and their waits. Never: starts audio (calls/CallPill.tsx takeAnswer does) or keeps the answer.

import type { ReadonlySignal } from '@preact/signals';
import { nativeCan, onNative, sendNative } from '../pwa/native-port.ts';

/** How long the app's port and its answer may take (a cold start hands the port at page load). */
export const APP_WAIT_MS = 8000;
/** How long the ring may take to show in the call list after a cold start; the app ends its call after 30 s. */
export const RING_WAIT_MS = 15_000;
/** How long the app may take to move the page to the PC that rang (it gives up itself after 5 s). */
export const MOVE_WAIT_MS = 7000;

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

/**
 * Resolves once the phone's page is on `pc`, the PC that rang (undefined: it is already). Only the Android app moves it (its
 * 'status' says callPc); without it – a browser, an older app, the iPhone – the ring is answered where the page is.
 */
export function atRingingPc(pc: string | undefined, waitMs: number = MOVE_WAIT_MS): Promise<void> {
  if (!pc || !nativeCan('callPc')) return Promise.resolve();
  return new Promise((resolve) => {
    let off: () => void = () => undefined;
    const finish = () => { clearTimeout(timer); off(); resolve(); };
    const timer = setTimeout(finish, waitMs);
    off = onNative('call.pc', (msg) => { if (msg.pc === pc) finish(); });
    if (!sendNative({ t: 'call.pc', pc })) finish();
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

/** Both: the app accepted this call, and it still rings. */
export async function mayAnswer(callId: string, calls: ReadonlySignal<readonly RingFacts[]>, waits: { app?: number; ring?: number } = {}): Promise<boolean> {
  return await appAccepted(callId, waits.app) && await stillRinging(callId, calls, waits.ring);
}
