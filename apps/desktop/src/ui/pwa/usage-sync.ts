// The Android app keeps a copy of the usage count's switch (10.12.2026: one switch for every device). Since 20.12.2026
// there is no switch – every install always counts –, so this page tells an app that holds 'off' (or a pending 'off' from
// its first screen) that the count is on: app → page {t:'usage', on, pending} (replayed), page → app {t:'usage', on: true,
// carried: true}. An older app sends `usage` without `pending`; it is answered the same way.
// Owns: that answer. Never: counts, writes a setting, or shows a switch.

import { onNative, sendNative } from './native-port.ts';

/** What the Android app holds of the switch. */
export interface AppUsage { on: boolean; pending: boolean }

/** The app's `usage` message, or undefined when it carries no value. */
export function appUsage(msg: { on?: unknown; pending?: unknown }): AppUsage | undefined {
  return typeof msg.on === 'boolean' ? { on: msg.on, pending: msg.pending === true } : undefined;
}

/** Whether the app must be told that the count is on. */
export const mustTell = (app: AppUsage): boolean => !app.on || app.pending;

/** Starts following; call where the page runs inside the Android app. Returns the stop. */
export function watchUsageCount(): () => void {
  return onNative('usage', (msg) => {
    const told = appUsage(msg);
    if (told && mustTell(told)) sendNative({ t: 'usage', on: true, carried: true });
  });
}
