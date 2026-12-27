// The quick way into feedback that only the Android app has: volume up and volume down pressed together (volume-keys.ts).
// Until the person knows it, the megaphone stands in the phone's top rows and its form says how; after "Got it" there, or
// once they used the keys, the megaphone leaves those rows and feedback stands at the bottom of Settings (SettingsNav.tsx).
// Owns: whether this phone's person knows the keys, kept on this phone. Never: the form, the keys or the sending.

import { signal } from '@preact/signals';
import { isAndroidApp } from '../pwa/native.ts';

const KEY = 'wf.feedbackKeys';
const read = (): boolean => { try { return localStorage.getItem(KEY) === 'known'; } catch { return false; } };
const known = signal(read());

export function learnKeys(): void {
  known.value = true;
  try { localStorage.setItem(KEY, 'known'); } catch { /* known while the page lives */ }
}

/** This phone has the keys and its person has not said they know them. */
export const teachKeys = (): boolean => isAndroidApp() && !known.value;
/** The megaphone has left the phone's top rows. */
export const feedbackInSettings = (): boolean => isAndroidApp() && known.value;

/** Tests: a fresh phone, as stored. */
export function resetKeys(): void { known.value = read(); }
