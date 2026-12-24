// 0.3.19 (23.11.2026, owner: "ein Teil im Hintergrund, das nur hört, ob das Ding wieder angeschaltet werden muss – anhand
// von Cron-Job oder Handyweckung"): the wake helper's pure decisions about its own life, used by sleeper-main.ts.
// - appRunning: run-state.json says 'running' AND its process is alive – a Task Manager kill leaves 'running' behind, and
//   the helper (started then by the broker service, resources/broker/Waker.cs) must not take that for a running app.
// - otherHelper: sleeper.json names another live helper – a second one ends at once (one per data folder).
// - dueDelay: the next timer until the company is needed; when that is, says shared/model/company-need.ts needOf.
// - companyGone (21.12.2026): helpers that outlived "Remove company" brought its folder back (logs\sleeper.log only) – a helper
//   whose data folder or wake file is missing, or whose folder holds the removal mark, ends quietly.
// - resting (12.1.3, 24.12.2026): the company ended itself because it stood still, so a wake another PC sends by itself starts it;
//   after any other end only a person's does.
// Owns: those decisions. Never: reads files, starts anything or touches the clock itself.

import type { RunState, SleeperMark } from '../../shared/model/launch.ts';

/**
 * The longest single timer. Timers stand still while the PC sleeps and the clock does not, so the helper looks at the clock
 * again this often: a time that came during the sleep starts the company at most this long after it (12.1.3; before: 15 min).
 */
export const DUE_TICK_MS = 60_000;

export type Alive = (pid: number) => boolean;

/** The app runs: state 'running' with a live pid (no pid at all – an older writer – counts as running). */
export function appRunning(state: Partial<RunState> | undefined, alive: Alive): boolean {
  if (state?.state !== 'running') return false;
  return typeof state.pid !== 'number' || alive(state.pid);
}

/** The company ended itself because it stood still (shared/model/company-rest.ts), and no person closed it since. */
export const resting = (state: Partial<RunState> | undefined): boolean => state?.state === 'quit' && state.by === 'rest';

/** Another live helper holds this data folder. */
export function otherHelper(mark: Partial<SleeperMark> | undefined, self: number, alive: Alive): boolean {
  return typeof mark?.pid === 'number' && mark.pid !== self && alive(mark.pid);
}

/** The next timer until `startAt`: never longer than DUE_TICK_MS, never negative. */
export function dueDelay(startAt: number, now: number): number {
  return Math.max(0, Math.min(startAt - now, DUE_TICK_MS));
}

/** What is there of the helper's company: its data folder, its wake file, the removal mark (shared/model/companies.ts REMOVED_FILE). */
export interface CompanyFiles { folder: boolean; wake: boolean; removed: boolean }

/** The company is gone: the helper ends, logs nothing more and never starts the app. */
export function companyGone(files: CompanyFiles): boolean {
  return !files.folder || !files.wake || files.removed;
}

/** A due timer and multiple devices can wake within the same second. Start at most one app. */
export function launchOnce<T>(running: () => boolean, launch: (args: T) => void): (args: T) => void {
  let starting = false;
  return (args) => {
    if (starting || running()) return;
    starting = true;
    launch(args);
  };
}
