// A file can move between two looks for a company at rest, long after its line on the feed was taken. Keep a pulse
// per running company, not a time: even several pieces in the same clock tick are progress. A failed request holds
// only while it runs; a retry timer, a queued file or a PC that is off is no activity.
// Owns: these in-memory facts for compose/rest-readiness.ts. Never: schedules transfers or decides when to rest.

import type { RuntimeServices } from '../../contracts.ts';

interface Activity { active: number; pulse: number }
const activities = new WeakMap<RuntimeServices, Activity>();

function activity(s: RuntimeServices): Activity {
  let state = activities.get(s);
  if (!state) { state = { active: 0, pulse: 0 }; activities.set(s, state); }
  return state;
}

export const fileTransferBusy = (s: RuntimeServices): boolean => (activities.get(s)?.active ?? 0) > 0;
export const filePulse = (s: RuntimeServices): number => activities.get(s)?.pulse ?? 0;
export function fileActivity(s: RuntimeServices): void { activity(s).pulse++; }

/** Cover the whole read or write, even when another transfer ends in the meantime. */
export async function withFileTransfer<T>(s: RuntimeServices, run: () => Promise<T>): Promise<T> {
  const state = activity(s);
  state.active++;
  try {
    const result = await run();
    fileActivity(s);
    return result;
  } finally { state.active--; }
}
