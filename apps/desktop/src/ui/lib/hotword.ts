// "Listen for 'Hey Autark'" (owner 16.12.2026: the bubble listens all the time, reacts to "Hey Autark", recognised on the
// phone): the Android app owns the switch and the listening (apps/android phoneuse/Hotword, WakeWord); Settings › General
// shows its row here, in the app only. {t:'hotword', on?, always?} → {t:'hotword', on, available, title, text, always?, alwaysTitle?,
// alwaysText?} – always (gap b1 G2): the second switch, any voice starts listening and the app decides whether it was meant for it.
// Owns: the switch's signal. Never: listens, records or decides the words – the app does.

import { signal } from '@preact/signals';
import { isAndroidApp } from '../pwa/native.ts';
import { onNative, sendNative } from '../pwa/native-port.ts';

export interface HotwordState { on: boolean; available: boolean; title: string; text: string; always?: { on: boolean; title: string; text: string } }

/** Null before the app said it (or without the app, or an app without the switch). */
export const hotword = signal<HotwordState | null>(null);
let listening = false;

/** The app's message as the row's state; null for anything else. */
export function readHotword(msg: Record<string, unknown>): HotwordState | null {
  if (typeof msg.on !== 'boolean' || typeof msg.available !== 'boolean') return null;
  const always = typeof msg.always === 'boolean' ? { on: msg.always, title: String(msg.alwaysTitle ?? 'Without the words').slice(0, 80), text: String(msg.alwaysText ?? '').slice(0, 400) } : undefined; // an older app: no row
  return { on: msg.on, available: msg.available, title: String(msg.title ?? 'Listen for “Hey Autark”').slice(0, 80), text: String(msg.text ?? '').slice(0, 400), ...(always ? { always } : {}) };
}

/** The phone's switch for Settings, or null where this page is not the Android app. */
export function useHotword(): HotwordState | null {
  if (!isAndroidApp()) return null;
  if (!listening) {
    listening = true;
    onNative('hotword', (msg) => { const state = readHotword(msg); if (state) hotword.value = state; });
    sendNative({ t: 'hotword' });
  }
  return hotword.value;
}

/** Turns the switch on or off; the app answers with the new state. False without a port. */
export function setHotword(on: boolean): boolean {
  return sendNative({ t: 'hotword', on });
}

/** b1 G2: the second switch – listening without the words; the app answers with the new state. False without a port. */
export function setHotwordAlways(always: boolean): boolean {
  return sendNative({ t: 'hotword', always });
}
