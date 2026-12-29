// How long "Add to this device" may take on a PC, and what holds a company's place meanwhile (23.12.2026). A PC under load
// needs minutes to start one more company, so the tap waits as long as it still can come: START_MS for the start, and every
// call around it outlasts the one inside (profile-pc.ts, company-offers.ts). One add per company key runs on this PC at a
// time, across its runtimes: a lock file beside the folders, which names the process that took it. A lock whose process is
// gone, or that is older than any add can be, was left by a crash.
// Owns: that file, the wait for a company to run, and the clock both use (tests bring their own).
// Never: makes or removes a company folder, or decides what an add does next (profile-pc.ts).
import { setTimeout as delay } from 'node:timers/promises';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, linkSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { WorkforceError } from '../../shared/errors.ts';
import { REMOVED_FILE } from '../../shared/model/companies.ts';
import type { StartLook } from '../root/companies.ts';

/** A company that was asked to start has this long until it runs. */
export const START_MS = 5 * 60_000;
/** No add takes this long: its start and then its join (profile-pc.ts FOLLOW_MS) end well before. */
export const STALE_MS = 20 * 60_000;
const LOOK_MS = 250;

export interface Time { now(): number; wait(ms: number): Promise<unknown> }
export const realTime: Time = { now: () => Date.now(), wait: (ms) => delay(ms) };

/** A company that just started, or whose file is busy, gives no answer yet and may a moment later: `ask` runs again, twice at most. */
export async function askAgain<T>(ask: () => Promise<T | undefined>, wanted: () => boolean, { wait }: Time = realTime): Promise<T | undefined> {
  for (let tries = 2; tries-- && wanted();) {
    await wait(3000);
    const got = wanted() ? await ask() : undefined;
    if (got) return got;
  }
  return undefined;
}

export const lockOf = (root: string, key: string): string => path.join(root, `.follow-${createHash('sha256').update(key).digest('hex').slice(0, 16)}.lock`);

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}

/** For how long somebody holds this lock; undefined: nobody does, or a crash left it. */
export function heldSince(file: string): number | undefined {
  try {
    const age = Math.max(0, Date.now() - statSync(file).mtimeMs);
    if (age >= STALE_MS) return undefined;
    let pid: unknown;
    try { pid = (JSON.parse(readFileSync(file, 'utf8')) as { pid?: unknown } | null)?.pid; } catch { /* being written, or an older version's: its age counts */ }
    return typeof pid === 'number' && Number.isInteger(pid) && pid > 0 && !alive(pid) ? undefined : age;
  } catch { return undefined; }
}

/**
 * Takes the lock, or answers false while somebody holds it. Only one runtime breaks a crash's lock: it renames it away first
 * (one rename wins), and a lock that turns out held by then – another runtime broke the old one and took it meanwhile –
 * goes back in place.
 */
export function takeLock(file: string): boolean {
  for (let tries = 0; tries < 2; tries++) {
    try { writeFileSync(file, JSON.stringify({ pid: process.pid }), { flag: 'wx' }); return true; } catch { /* there already */ }
    if (heldSince(file) !== undefined) return false;
    try {
      const aside = `${file}.${randomBytes(6).toString('hex')}.old`;
      renameSync(file, aside);
      const held = heldSince(aside) !== undefined;
      if (held) { try { linkSync(aside, file); } catch { /* a newer one is there */ } }
      unlinkSync(aside);
      if (held) return false;
    } catch { /* gone meanwhile: the next try takes it */ }
  }
  return false;
}

export function freeLock(file: string): void {
  try { unlinkSync(file); } catch { /* gone */ }
}

/** Waits until nobody holds the lock any more. */
export async function lockFree(file: string, { now, wait }: Time = realTime): Promise<void> {
  for (const end = now() + STALE_MS; heldSince(file) !== undefined && now() < end;) await wait(2 * LOOK_MS);
}

/**
 * Starts the company in `dir` with `open` and waits until it runs. An app too busy to answer `open` in time still starts it;
 * a start it refuses, or a folder that is gone meanwhile, ends the wait at once. After `startMs` it goes on without: the call
 * that follows says that the company does not run. `runs` gets the same `look` each time, for what it learned before (companyAnswers).
 */
export async function startCompany(dir: string, how: { runs(dir: string, look: StartLook): boolean | Promise<boolean>; open(): Promise<unknown>; startMs?: number; time?: Time; stopping?(): boolean }): Promise<void> {
  const { runs, open, startMs = START_MS, time: { now, wait } = realTime } = how;
  const look: StartLook = {};
  if (await runs(dir, look)) return;
  const end = now() + startMs;
  try { await open(); } catch (error) { if (!(error instanceof WorkforceError && error.code === 'timeout')) throw error; }
  while (!(await runs(dir, look)) && now() < end) {
    if (how.stopping?.() || !existsSync(dir) || existsSync(path.join(dir, REMOVED_FILE))) throw new WorkforceError('unavailable', 'This company was removed while it started.');
    await wait(LOOK_MS);
  }
}
