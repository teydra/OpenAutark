// "Listen for 'Hey Autark'" (owner 16.12.2026: the bubble listens all the time, reacts to "Hey Autark", recognised on the
// phone): the Android app owns the switch and the listening (apps/android phoneuse/Hotword, WakeWord); Settings › General
// shows its row here, in the app only. {t:'hotword', on?, always?} → {t:'hotword', on, available, title, text, always?, alwaysTitle?,
// alwaysText?, locked?, lockedTitle?, lockedText?} – always (gap b1 G2): the second switch, any voice starts listening and the app
// decides whether it was meant for it. locked (owner 22.12.2026: "im Lockscreen oder Bildschirm aus"): the third, turned on along with the first.
// Since 23.12.2026 the bubble on the phone is the only place for these switches: an app that has them there answers nothing here, and
// the row does not show. An older app still answers and has no other switch, so its row stays as long as such apps are in use.
// For such an app General says whether it listens, with a way to those switches (useBubbleHey).
// Owns: the switch's signal and that answer. Never: listens, records or decides the words – the app does.

import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { isAndroidApp } from '../pwa/native.ts';
import { onNative, sendNative } from '../pwa/native-port.ts';

export interface HotwordMore { on: boolean; title: string; text: string }
export interface HotwordState { on: boolean; available: boolean; title: string; text: string; always?: HotwordMore; locked?: HotwordMore }

/** Null before the app said it (or without the app, or an app without the switch). */
export const hotword = signal<HotwordState | null>(null);
let listening = false;

/** The app's message as the row's state; null for anything else. */
export function readHotword(msg: Record<string, unknown>): HotwordState | null {
  if (typeof msg.on !== 'boolean' || typeof msg.available !== 'boolean') return null;
  const always = typeof msg.always === 'boolean' ? { on: msg.always, title: String(msg.alwaysTitle ?? 'Without the words').slice(0, 80), text: String(msg.alwaysText ?? '').slice(0, 400) } : undefined; // an older app: no row
  const locked = typeof msg.locked === 'boolean' ? { on: msg.locked, title: String(msg.lockedTitle ?? 'Also while the phone is locked').slice(0, 80), text: String(msg.lockedText ?? '').slice(0, 400) } : undefined;
  return { on: msg.on, available: msg.available, title: String(msg.title ?? 'Listen for “Hey Autark”').slice(0, 80), text: String(msg.text ?? '').slice(0, 400), ...(always ? { always } : {}), ...(locked ? { locked } : {}) };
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

/** Whether "Hey Autark" listens on this phone, whose bubble holds its switches; undefined where no app says so. Asked again when the person comes back from them. */
export function useBubbleHey(): boolean | undefined {
  const [ready, setReady] = useState<boolean>();
  useEffect(() => {
    if (!isAndroidApp()) return;
    const off = onNative('bubble.hey', (msg) => setReady(msg.ready === true));
    const ask = () => { sendNative({ t: 'bubble.hey' }); };
    ask();
    window.addEventListener('focus', ask);
    return () => { off(); window.removeEventListener('focus', ask); };
  }, []);
  return ready;
}

/** Opens those switches: the bubble comes out with its gear open. */
export const openBubbleGear = (): boolean => sendNative({ t: 'bubble.gear' });

/** Turns the switch on or off; the app answers with the new state. False without a port. */
export function setHotword(on: boolean): boolean {
  return sendNative({ t: 'hotword', on });
}

/** b1 G2: the second switch – listening without the words; the app answers with the new state. False without a port. */
export function setHotwordAlways(always: boolean): boolean {
  return sendNative({ t: 'hotword', always });
}

/** The third switch – listening with the phone locked or its screen off; the app answers with the new state. False without a port. */
export function setHotwordLocked(locked: boolean): boolean {
  return sendNative({ t: 'hotword', locked });
}
