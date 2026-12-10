// The Android app's copy of "Count my use anonymously" follows the PC's one value, settings.usage.count (owner 10.12.2026:
// one rule, one switch on every device). The phone counts by itself, even before this page has loaded, so the app keeps a
// copy of the value; this page keeps the copy true: app → page {t:'usage', on, pending} (replayed) says what the app holds and
// whether the person set it there since the PC last heard (`pending`: a tick on the phone's first screen, or an 'off' of an
// older app that was never carried over); page → app {t:'usage', on, carried: true} is the PC's value. A pending value of the
// phone is written to the PC once – the latest word of the person wins – and carried back; every other time the PC's value wins.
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
  if (app.pending) return app.on === shared ? { tell: shared } : { setShared: app.on, tell: app.on };
  return app.on === shared ? {} : { tell: shared };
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
    if (typeof msg.on !== 'boolean') return;
    app = { on: msg.on, pending: msg.pending === true };
    run();
  });
  const stop = effect(() => { void settings.value?.usage?.count; run(); });
  return () => { off(); stop(); };
}
