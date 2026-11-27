// The phone page's start (owner 27.11.2026: the phone app carries its own interface; the PC serves data only): this
// device's copy of the last data (offline-cache.ts), the person mark (person-access.ts) and Back layer by layer (back.ts).
// The app hands the page its device token (#token=, read by lib/rpc.ts); there is no pairing in the page.
// Owns: what the phone build needs beyond the shared UI at start.
// Never: runs inside the Electron window (desktop has the preload bridge), never logs or
// displays the token; the token is kept only in localStorage 'wf.token' (read by lib/rpc.ts).

import { platform } from '../lib/platform.ts';
import { watchOfflineCopy } from './offline-cache.ts';
import { watchPersonMark } from './person-access.ts';
import { startBack } from './back.ts';

/** Entry for the phone build; call before rpc.start(). */
export function startPwa(): void {
  if (platform === 'desktop') return;
  watchOfflineCopy(); // 19.11.2026: the whole app opens without the PC, with its last data
  watchPersonMark(); // F-52: a person's token – a removed person sees their own screen (AccessRequest.tsx)
  startBack(); // B-078: one Back layer by layer (the Android app calls window.autarkBack, the iPhone app an edge swipe)
}
