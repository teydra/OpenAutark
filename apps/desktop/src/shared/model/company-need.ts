// When a closed company starts by itself (12.1.3, 23.12.2026, owner: "der Broker soll erkennen … durch einen Cronjob, oder weil
// die KI eigentlich gerade noch gearbeitet hat … auch nach einem Neustart vom PC"). One rule for everything that waits beside a
// closed company: the wake helper (runtime/devices/sleeper-main.ts, and word for word in resources/broker/WakeHelper.cs
// `Life.NeedOf`) and a launcher start (main/launcher-companies.ts). The caller has already seen that the app does not run.
// - open work (work-state.json `open`) starts it at once;
// - the next task time or wake starts it then; one that passed while the PC was off starts it now – the runtime does late work
//   and says how late (tasks/due.ts). So does one whose start died before its runtime got to it: no time is lost to a crash;
// - closing has to close: after the person's own quit open work waits for the next sign-in or PC start (`since`) or for a due
//   time, and a due time leaves the quit PERSON_SETTLE_MS. A clock set back puts that quit into the future: it still holds, up to
//   CLOCK_SLIP_MS ahead – a mark further off is damaged and holds nothing for ever;
// - an update keeps UPDATE_GRACE_MS;
// - a company that ended itself because it stood still (by: 'rest', company-rest.ts) is held by nothing: open work or a due time
//   starts it at once. Only then does a file exchange count too, even if its time passed before the company finished closing;
// - an app that keeps dying is started ever more rarely: from the CRASH_ENDS-th unexpected end in a row (`fails`, main/launcher.ts
//   counts them) the next start waits 30 minutes from the last one, then 1, 2, 4 and at most 8 hours. A start by hand, a quit, a
//   run of 30 minutes and a restart of the PC each begin anew.
// Owns: that rule. Never: reads files, looks at processes or starts anything.

import { resting } from './company-rest.ts';
import { UPDATE_GRACE_MS, type RunState, type WorkState } from './launch.ts';

export const PERSON_SETTLE_MS = 5 * 60_000;
export const CRASH_ENDS = 3;
export const CRASH_WINDOW_MS = 30 * 60_000;
export const CLOCK_SLIP_MS = 24 * 60 * 60_000;
/** How long the start after `fails` unexpected ends in a row (CRASH_ENDS or more) waits, from the last start on. */
export const crashHoldMs = (fails: number): number => CRASH_WINDOW_MS * 2 ** Math.min(fails - CRASH_ENDS, 4);

export interface NeedInput {
  work: Partial<WorkState> | undefined; // work-state.json
  nextDue: number | null | undefined; // next-due.json's `at`: only without a work state (an older version wrote it)
  run: Partial<RunState> | undefined; // run-state.json
  now: number;
  since: number; // when this PC started, or the person signed in where that is known
}

/** When to start the company (now or later) and why. */
export interface Need { at: number; why: 'open' | 'due' | 'files' }

const time = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
const count = (value: unknown): number => Math.max(0, Math.floor(time(value) ?? 0));

/** The unexpected ends in a row, the one just found among them. `stopped`: the run state's time, undefined when it lies in the future. */
export function failsOf(run: Partial<RunState> | undefined, stopped: number | undefined, since: number): number {
  if (!run || stopped === undefined || stopped < since) return 0; // it ended with the PC or the session
  if (run.state === 'running') return count(run.fails) + 1;
  return run.state === 'quit' && run.by === 'launcher' ? Math.max(count(run.fails), CRASH_ENDS) : 0; // the launcher's own cap
}

/** undefined: nothing needs this company – it stays closed. */
export function needOf(input: NeedInput): Need | undefined {
  const { work, run, now, since } = input;
  const marked = time(run?.at);
  const stopped = marked !== undefined && marked <= now ? marked : undefined; // a mark from the future (a clock set back) is no time to count from
  const held = run?.state === 'quit' && run.by === 'person' && marked !== undefined && marked >= since && marked - now < CLOCK_SLIP_MS;
  const from = Math.max(now, holdUntil(run, stopped, since));

  if (work?.open === true && !held) return { at: from, why: 'open' }; // nothing can start earlier
  const next = time(work ? work.next : input.nextDue);
  // Due before the last start or quit: the running app had it already – what is left of it is open work. But a runtime that got
  // to it has written a later word; a word older than that time means it never did (the app died while it was starting).
  const word = time(work?.at);
  const fresh = next !== undefined && (stopped === undefined ? next > now : next > stopped || (word !== undefined && word < next));
  const due: Need | undefined = fresh ? { at: Math.max(next, from, held && stopped !== undefined ? stopped + PERSON_SETTLE_MS : 0), why: 'due' } : undefined;
  const filesAt = resting(run) && work?.removed !== true ? time(work?.filesAt) : undefined;
  if (filesAt === undefined) return due;
  const at = Math.max(filesAt, from);
  return due && due.at <= at ? due : { at, why: 'files' };
}

/** Until when nothing starts it: an update still installing, or too many unexpected ends in a row. */
function holdUntil(run: Partial<RunState> | undefined, stopped: number | undefined, since: number): number {
  if (stopped === undefined) return 0;
  if (run?.state === 'quit' && run.by === 'update') return stopped + UPDATE_GRACE_MS;
  const fails = failsOf(run, stopped, since);
  return fails < CRASH_ENDS ? 0 : stopped + crashHoldMs(fails);
}
