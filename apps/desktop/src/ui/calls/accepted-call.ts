// Calls rebuilt (REVIEW 07.12.2026 U-1): an address must never open the microphone by itself. The Android app's Accept
// opens #/chat/<id>?answer=<callId>&autoAudio=1, but anything can open such an address (a link, a bookmark, a page). So the
// page answers only when both hold: the app, asked over its own port ({t:'call.accepted'} → {t:'call.accepted', callId}),
// says that this call is the one whose Accept was tapped, and the call still rings. A browser has no port, and an older app
// does not answer: there the address only opens the chat, whose incoming card has its own Accept.
// While the page asks, the ring is taken: the call row stays 'ringing' until the voice stands, and the page must not show
// its own ring card, line or tone over the call the person just accepted (10.12.2026).
// The same holds for a call that starts (23.12.2026): '#/chat/<id>?call=1' always opens the chat, and its call starts only when
// the Android app, asked {t:'call.opened'}, names this chat ({t:'call.opened', chat, left, chatRef?}, once): its own bubble opened it and
// waits `left` ms more. 'status' callOpened says that the app answers this. A page that has only just started may not know yet
// what this phone may do (7.1.28): the call waits for that (settled), and never longer than the bubble does.
// Which PC answers (21.1.69): only the PC that rang holds the call live – its agent speaks there, its call.say reaches it – and
// the phone's page is on whichever PC of the company its link came up on first. So the answer asks the PC that rang
// (calls.start `there`); another PC refuses, naming it, and the app moves the page there (atRingingPc: {t:'call.pc', pc} →
// the same with `on`: the page rides that PC now, or the app gave up).
// Owns: these checks, their waits, the app's move and the set of taken rings. Never: starts audio (calls/CallPill.tsx takeAnswer does) or keeps the answer.

import { effect, signal, type ReadonlySignal } from '@preact/signals';
import { RING_MS } from '../../shared/model/call.ts';
import { isAndroidApp } from '../pwa/native.ts';
import { onNative, sendNative } from '../pwa/native-port.ts';

/** How long the app's port and its answer may take (a cold start hands the port at page load). */
export const APP_WAIT_MS = 8000;
/** How long the ring may take to show in the call list after a cold start; the app ends its call after 30 s. */
export const RING_WAIT_MS = 15_000;
/** How long the app may take to move the page to the PC that rang (it says `on: false` itself after 5 s). */
export const MOVE_WAIT_MS = 7000;
/** How long the app's word on a call it opened may take: as long as its bubble waits for the call (DotCall.START_MS). */
export const OPENED_WAIT_MS = 20_000;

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

/** How long, in ms, the call of exactly this chat may still start, because the Android app opened it itself: as long as its
 *  bubble waits, or the rest of `waitMs` when an older app does not say. 0: no call – so in a browser, a PC window and the iPhone app. */
export function openedCallLeft(chatId: string, waitMs: number = OPENED_WAIT_MS, android: boolean = isAndroidApp(), chatRef?: string): Promise<number> {
  if (!android) return Promise.resolve(0);
  const until = Date.now() + waitMs;
  const rest = (left: unknown) => Math.max(0, Math.min(typeof left === 'number' ? left : waitMs, until - Date.now()));
  return new Promise((resolve) => {
    let done = false;
    const offs: Array<() => void> = [];
    const finish = (value: number) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      for (const off of offs) off();
      resolve(value);
    };
    const timer = setTimeout(() => finish(0), waitMs);
    const listen = (type: string, fn: (msg: Record<string, unknown>) => void) => {
      if (done) return;
      const off = onNative(type, fn);
      if (done) off(); else offs.push(off); // a replayed message may have settled it already
    };
    listen('call.opened', (msg) => finish(msg.chat === chatId && msg.chatRef === chatRef ? rest(msg.left) : 0));
    listen('status', (msg) => { if (msg.callOpened !== true) finish(chatRef === undefined ? rest(undefined) : 0); });
    listen('port', () => { sendNative({ t: 'call.opened' }); });
  });
}

/**
 * Asks the app to put the phone's page on `pc`, the PC that rang; true once the page rides it (the app pins it there for a
 * minute, also across a link flap), false when the app gave up, did not answer or is not there. Only the Android app does
 * this (its 'status' says callPc).
 */
export function atRingingPc(pc: string, waitMs: number = MOVE_WAIT_MS): Promise<boolean> {
  return new Promise((resolve) => {
    let off: () => void = () => undefined;
    const finish = (on: boolean) => { clearTimeout(timer); off(); resolve(on); };
    const timer = setTimeout(() => finish(false), waitMs);
    off = onNative('call.pc', (msg) => { if (msg.pc === pc) finish(msg.on === true); });
    if (!sendNative({ t: 'call.pc', pc })) finish(false);
  });
}

/** Waits until `check` says true or false (undefined: not yet), asked again whenever a signal it read changes; false after `waitMs`. */
export function settled(check: () => boolean | undefined, waitMs: number): Promise<boolean> {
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
    off = effect(() => {
      const value = done ? undefined : check();
      if (value !== undefined) finish(value);
    });
    if (done) off();
  });
}

/** The call rings now. Waits for it to show in the list (empty until the runtime answered); false once it is anything else. */
export function stillRinging(callId: string, calls: ReadonlySignal<readonly RingFacts[]>, waitMs: number = RING_WAIT_MS): Promise<boolean> {
  return settled(() => {
    const call = calls.value.find((one) => one.callId === callId);
    return call && call.state === 'ringing' && (call.until ?? 0) > Date.now();
  }, waitMs);
}

// Hold a ring through the whole tap (including the Android check). Keep a success only for the lifetime
// of a ring, so a late calls.live cannot make it ring again. Prune at the next tap, without another timer.
const taken = signal<ReadonlyMap<string, number>>(new Map());

export function isTaken(callId: string, now: number): boolean {
  return (taken.value.get(callId) ?? 0) > now;
}

export async function takeRing(callId: string, act: () => Promise<boolean>): Promise<void> {
  const now = Date.now();
  const next = new Map([...taken.peek()].filter(([, until]) => until > now));
  if (next.has(callId)) return;
  taken.value = next.set(callId, Infinity);
  let done = false;
  try {
    done = await act();
  } finally {
    const current = new Map(taken.peek());
    if (done) current.set(callId, Date.now() + RING_MS); else current.delete(callId);
    taken.value = current;
  }
}

/** A bare address, an old app or another phone's accept never opens audio. */
export async function mayAnswer(callId: string, calls: ReadonlySignal<readonly RingFacts[]>, waits: { app?: number; ring?: number } = {}): Promise<boolean> {
  return await appAccepted(callId, waits.app) && stillRinging(callId, calls, waits.ring);
}
