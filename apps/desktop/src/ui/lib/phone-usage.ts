// "Count my use anonymously" on the Android phone (21.12.2026, privacy page "No switch on a computer"): a PC always counts
// since 0.3.71; the Android app keeps its own switch, on by default, and it covers only the phone's own signal, sent while
// the app is in front (apps/android usage/UsageCount). Settings › General shows its row here, in the app only, so the
// person reaches it after pairing too. {t:'usage'} asks, {t:'usage', on, set: true} is the person's tap; the app answers
// {t:'usage', on, own: true, title, text}. An app before 0.3.73 sends no `own` – its switch was a copy of the PC's value –
// and gets no row.
// Owns: the row's signal. Never: a value of its own for the phone (the PC carries nothing to it), counts or settings.json.

import { signal } from '@preact/signals';
import { isAndroidApp } from '../pwa/native.ts';
import { onNative, sendNative } from '../pwa/native-port.ts';

export interface PhoneUsageState { on: boolean; title: string; text: string }

/** Null before the app said it (or without the app, or an app whose switch is not its own). */
export const phoneUsage = signal<PhoneUsageState | null>(null);
let listening = false;

/** The app's message as the row's state; null for an older app's copy (no `own`) and anything else. */
export function readPhoneUsage(msg: Record<string, unknown>): PhoneUsageState | null {
  if (typeof msg.on !== 'boolean' || msg.own !== true) return null;
  return { on: msg.on, title: String(msg.title ?? 'Count my use anonymously').slice(0, 80), text: String(msg.text ?? '').slice(0, 400) };
}

/** The phone's switch for Settings, or null where this page is not the Android app. */
export function usePhoneUsage(): PhoneUsageState | null {
  if (!isAndroidApp()) return null;
  if (!listening) {
    listening = true;
    onNative('usage', (msg) => { const state = readPhoneUsage(msg); if (state) phoneUsage.value = state; });
    sendNative({ t: 'usage' });
  }
  return phoneUsage.value;
}

/** The person's tap: the phone keeps it and answers with the new state. False without a port. */
export function setPhoneUsage(on: boolean): boolean {
  return sendNative({ t: 'usage', on, set: true });
}
