// Where the page's stored data comes from (phone-local 02.12.2026, identity-sync §3.7 "the page reads only its local
// store"): inside a phone app from this device's own store – the units of the sync (pwa/units.ts), read into the store's
// signals by pwa/local-page.ts – so its lists and views never load chats, lines, tasks, agents or people by call; calls stay
// for actions and for older lines outside the window. Elsewhere by call and event: the desktop window's runtime is on the
// PC itself (its MessagePort), and a browser outside a phone app loads and hears its PC as before.
// Until that store was filled once, an empty list there means "not here yet", not "none" (storeFilled).
// Owns: the one switch, set once at start (pwa/device-copy.ts restoreDeviceCopy), and whether the store behind it was filled
// (set by pwa/local-page.ts). Never: reads or writes data.

import { signal } from '@preact/signals';

let local = false;

/** False in a phone app until a pull of its store has reached the end once; always true elsewhere. */
export const storeFilled = signal(true);

/** True inside a phone app: the page's chats, lines, tasks, agents and people are its local store's. */
export const readsLocal = (): boolean => local;

/** Set at start in a phone app (tests switch it back). */
export function readLocal(on = true): void {
  local = on;
  storeFilled.value = !on;
}
