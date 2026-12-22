// Whether this window asks for the terms (TermsCard.tsx draws the card). One answer per PC serves all its companies
// (runtime/root/terms.ts), so a window that still asks reads it again each time it comes to the front: another company's
// window may have taken the Accept by then. Stanislaus 22.12.2026: "es braucht nicht bei jedem Update einen, dass man den
// Autark-Nutzungsrichtlinien zustimmt" – before this, each open company window read once and asked on its own.
// Owns: the signal and when it is read. Never: the card, the call itself or the stored answer.

import { signal } from '@preact/signals';

/** The runtime said they are not accepted yet. */
export const termsAsked = signal(false);

/** Where the watch hears that the window came to the front (window focus, page visible); a fake in unit tests. */
export interface TermsFront { on(fn: () => void): () => void }

const WINDOW_FRONT: TermsFront = {
  on: (fn) => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};
    const shown = () => { if (document.visibilityState === 'visible') fn(); };
    window.addEventListener('focus', fn);
    document.addEventListener('visibilitychange', shown);
    return () => { window.removeEventListener('focus', fn); document.removeEventListener('visibilitychange', shown); };
  },
};

/** Reads the state now and, while it still asks, again at each return to the front; once accepted it stops listening.
 *  A runtime that cannot say does not lock the person out (the signal stays as it was). Returns the stop. */
export function watchTerms(read: () => Promise<{ accepted: boolean }>, front: TermsFront = WINDOW_FRONT): () => void {
  let stop: (() => void) | undefined;
  const end = () => { stop?.(); stop = undefined; };
  const check = (): void => {
    read().then((state) => {
      termsAsked.value = !state.accepted;
      if (state.accepted) end();
    }, () => undefined);
  };
  stop = front.on(() => { if (termsAsked.value) check(); });
  check();
  return end;
}
