// Whether this window asks for the terms (TermsCard.tsx draws the card). On a computer one answer serves all its companies
// (runtime/root/terms.ts), so a window that still asks reads it again each time it comes to the front: another company's
// window may have taken the Accept by then. While the setup's choice card shows (first-run.ts `choosing`) it does not ask
// yet: whoever joins with their own ID may have accepted on another device, and that answer comes with joining. Once the
// choice is made it reads again, behind the empty card – never the company first and the question after it.
// A phone asks by its own rule (pwa/phone-terms.ts) over the same signal.
// Where a user is asked for first (first-run.ts bareWindow) no question comes before the terms: until an answer is known the
// window holds, and says so when it could not be read.
// Owns: the signals and when a computer's window reads. Never: the card, the call itself or the stored answer.

import { effect, signal, untracked, type ReadonlySignal } from '@preact/signals';

/** The question covers this window: nobody is known to have accepted. */
export const termsAsked = signal(false);
/** It covers already, but whether to ask is just being read: the card stays empty that long. */
export const termsReading = signal(false);

/** The runtime has said, at least once in this window, whether they are accepted. */
export const termsKnown = signal(false);
/** It could not say, and nothing is known yet. */
export const termsUnread = signal(false);

/** Where the watch hears that the window came to the front (window focus, page visible); a fake in unit tests. */
export interface TermsFront { on(fn: () => void): () => void }

export const WINDOW_FRONT: TermsFront = {
  on: (fn) => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};
    const shown = () => { if (document.visibilityState === 'visible') fn(); };
    window.addEventListener('focus', fn);
    document.addEventListener('visibilitychange', shown);
    return () => { window.removeEventListener('focus', fn); document.removeEventListener('visibilitychange', shown); };
  },
};

const NEVER: ReadonlySignal<boolean> = signal(false);
let readings = 0;

/** Reads the state now and, while it still asks, again at each return to the front; once accepted it stops listening.
 *  `later`: not asked while this holds, and read again when it ends.
 *  A runtime that cannot say does not lock the person out (the signal stays as it was). `wait`: no answer after so long is
 *  the same as one that cannot say, until it comes. Only the newest reading counts, and none after the stop. Returns the stop. */
export function watchTerms(read: () => Promise<{ accepted: boolean }>, front: TermsFront = WINDOW_FRONT, later: ReadonlySignal<boolean> = NEVER, wait?: number): () => void {
  let open = false; // the last answer was: not accepted
  let stops: Array<() => void> = [];
  let newest = 0;
  const end = () => { newest = 0; for (const stop of stops.splice(0)) stop(); };
  const check = (): void => {
    const mine = newest = ++readings;
    const none = () => { if (mine !== newest) return; termsUnread.value = !termsKnown.peek(); termsReading.value = false; };
    const timer = wait ? setTimeout(none, wait) : undefined;
    read().finally(() => clearTimeout(timer)).then((state) => {
      if (mine !== newest) return;
      termsReading.value = false;
      open = !state.accepted;
      termsKnown.value = true;
      termsUnread.value = false;
      termsAsked.value = open && !later.peek();
      if (state.accepted) end();
    }, none);
  };
  stops = [front.on(() => { if (termsAsked.peek()) check(); }), effect(() => {
    const wait = later.value;
    if (!open) return;
    untracked(() => {
      if (!wait) { termsReading.value = true; check(); }
      termsAsked.value = !wait;
    });
  })];
  check();
  return end;
}
