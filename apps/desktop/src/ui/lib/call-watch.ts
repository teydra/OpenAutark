// The Android app's notification access, which it needs to notice incoming calls. Page → app {t:'callWatch'} asks,
// {t:'callWatch', open:true} opens Android's setting; app → page {t:'callWatch', access, available} (again when the app
// comes back to the front). `available` false: this build of the app cannot watch calls.
// Owns: the signal of the app's last answer. Never: watches calls itself, or asks Android.

import { signal } from '@preact/signals';
import { isAndroidApp } from '../pwa/native.ts';
import { onNative, sendNative } from '../pwa/native-port.ts';

const access = signal<boolean | null>(null);
let listening = false;

/** Whether the app may see call notifications; null where there is no row to show (no app, an old one, or no such build). */
export function useCallWatch(): boolean | null {
  if (!isAndroidApp()) return null;
  if (!listening) {
    listening = true;
    onNative('callWatch', (msg) => {
      if (typeof msg.access !== 'boolean') return;
      access.value = msg.available === false ? null : msg.access;
    });
    sendNative({ t: 'callWatch' });
  }
  return access.value;
}

export function openCallAccess(): void {
  sendNative({ t: 'callWatch', open: true });
}
