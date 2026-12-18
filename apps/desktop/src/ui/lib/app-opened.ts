// Tells the PC that the person just opened the app: once when this page first has its connection, and each time it comes
// back to the front. The PC decides what follows (runtime/offers/offers.ts: one question to somebody new, in a quiet moment).
// A reconnect of a page that stayed in front is no opening.
// Owns: this one call. Never: decides or draws anything.

import { effect } from '@preact/signals';
import { rpc } from './rpc.ts';

/** Starts reporting; returns the stop. */
export function reportAppOpened(doc: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'> = document): () => void {
  let waiting = true; // an opening not yet told: it waits for the connection
  const tell = (): void => {
    if (!waiting || doc.visibilityState !== 'visible' || rpc.status.peek() !== 'open') return;
    waiting = false;
    void rpc.call('ui.opened').catch(() => undefined); // an older PC does not know it: nothing to offer then
  };
  const shown = (): void => {
    if (doc.visibilityState !== 'visible') return;
    waiting = true;
    tell();
  };
  doc.addEventListener('visibilitychange', shown);
  const off = effect(() => { if (rpc.status.value === 'open') tell(); });
  return () => { off(); doc.removeEventListener('visibilitychange', shown); };
}
