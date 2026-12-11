// The Android app's copy of "Count my use anonymously" follows the PC's one value, settings.usage.count (owner 10.12.2026:
// one rule, one switch on every device). The phone counts by itself, even before this page has loaded, so the app keeps a
// copy of the value; this page keeps the copy true: app → page {t:'usage', on, pending} (replayed) says what the app holds and
// whether the person set it there since the PC last heard (`pending`: a tick on the phone's first screen, or an 'off' of an
// older app that was never carried over); page → app {t:'usage', on, carried: true} is the PC's value. A pending value of the
// phone's 'off' is written to the PC once and carried back; a pending 'on' never overrides a shared 'off' (privacy first:
// a stale first-screen tick must not switch every device back on). Every other time the PC's value wins. An older app sends
// `usage` without `pending`; this page ignores it, so it never tells that app to switch a phone's 'off' back on (Felix #590).
// Owns: the rule (usageMoves) and its wiring to the settings signal and the native port. Never: counts, or shows a switch (Settings › General does).

import { effect } from '@preact/signals';
import { settings, updateSettings } from '../lib/store.ts';
import { onNative, sendNative } from './native-port.ts';

/** What the Android app holds of the switch. */
export interface AppUsage { on: boolean; pending: boolean }

/** What to do so that app and PC hold one value: write `setShared` to the PC's setting, `tell` the app the value to keep. */
export interface UsageMoves { setShared?: boolean; tell?: boolean }

/** The one rule. `shared` is settings.usage.count (true when never set). */
export function usageMoves(app: AppUsage, shared: boolean): UsageMoves {
  if (app.pending && !app.on && shared) return { setShared: false, tell: false };
  return app.on === shared && !app.pending ? {} : { tell: shared };
}

/** The app's `usage` message, or undefined when it is not this app's own (an older app sends no boolean `pending`). */
export function appUsage(msg: { on?: unknown; pending?: unknown }): AppUsage | undefined {
  return typeof msg.on === 'boolean' && typeof msg.pending === 'boolean' ? { on: msg.on, pending: msg.pending } : undefined;
}

/** Starts following; call where the page runs inside the Android app. Returns the stop. */
export function watchUsageCount(): () => void {
  let app: AppUsage | undefined;
  let writing = false; // a phone's value is on its way to the PC: nothing else moves until it is saved
  const run = () => {
    const current = settings.peek();
    if (!app || !current || writing) return;
    const moves = usageMoves(app, current.usage?.count !== false);
    if (moves.setShared !== undefined) {
      const value = moves.setShared;
      writing = true;
      void updateSettings({ usage: { count: value } })
        .then(() => { writing = false; sendNative({ t: 'usage', on: value, carried: true }); })
        .catch(() => { writing = false; }); // still pending in the app: the next change of settings tries again
    } else if (moves.tell !== undefined) sendNative({ t: 'usage', on: moves.tell, carried: true });
  };
  const off = onNative('usage', (msg) => {
    const told = appUsage(msg);
    if (!told) return;
    app = told;
    run();
  });
  const stop = effect(() => { void settings.value?.usage?.count; run(); });
  return () => { off(); stop(); };
}
