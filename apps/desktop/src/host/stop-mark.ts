// Stopping an add that has not come through yet (27.12.2026). The claim (company-loading.ts claimStop) puts a file beside the
// tap's mark; linking that very file as the removal mark (REMOVED_FILE) is the one step that decides, and cancelling is
// unlinking it: one of the two wins, whoever is slower finds the file gone.
// An add that was filling had joined already, so the company's other PCs list this one and have to hear that it went. Only
// the company itself can sign that, and after the stop it never runs again. So its claim `waits` until the company has put
// the goodbye into the file, whole and ready to send: the stop and what it still owes then come to be in the same step, and
// a crash after it loses neither. The debt goes when a PC heard the goodbye, or when the sweep has written it down beside
// the companies (runtime/company/parcels.ts reads it there) – always before the folder goes to the bin.
// Owns: this file from the claim to the bin, and the debt in it. Never: what a goodbye says, who may stop, or the removal.

import { closeSync, existsSync, fsyncSync, ftruncateSync, linkSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { REMOVED_FILE } from '../shared/model/companies.ts';
import { persistChanges } from './replacement-durability.ts';

/** Beside the company folders: what this PC still has to tell for companies that are gone from it. */
export const LEAVING_DIR = '.leaving';
/** Such a file until it is the removal mark. It may hold a goodbye's one-purpose key, so no backup takes it. */
export const STOPPING = '.stopping-';

/** A goodbye still to be told: the file it becomes beside the companies, and what that holds. */
export interface Owed { name: string; parcel: object }
interface StopMark { at: number; stop: string; waits?: true; owed?: Owed; name?: string }

const PARCEL = /^[0-9a-f]{24}\.json$/;
const NONCE = /^[0-9a-f]{64}$/;
const isNonce = (nonce: unknown): nonce is string => typeof nonce === 'string' && NONCE.test(nonce);
const fileOf = (dir: string, nonce: string): string => path.join(dir, STOPPING + nonce);
const gone = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT';

/** undefined: no such file, or none that says anything. Another error is the caller's. */
function readStop(file: string): Partial<StopMark> | undefined {
  let text: string;
  try { text = readFileSync(file, 'utf8'); } catch (error) { if (gone(error)) return undefined; throw error; }
  try {
    const mark: unknown = JSON.parse(text);
    return mark && typeof mark === 'object' && !Array.isArray(mark) ? mark as Partial<StopMark> : undefined;
  } catch { return undefined; }
}

function clearStops(dir: string): void {
  for (const name of readdirSync(dir)) if (name.startsWith(STOPPING)) rmSync(path.join(dir, name), { force: true });
}

/** A new claim's file. Those of claims whose app ended go first: no live one is left when a new one is made. */
export function openStop(dir: string, nonce: string, waits: boolean): { cancel(): void } {
  clearStops(dir);
  const file = fileOf(dir, nonce);
  const mark: StopMark = { at: Date.now(), stop: nonce, ...(waits ? { waits } : {}) };
  writeFileSync(file, `${JSON.stringify(mark)}\n`, { flag: 'wx', mode: 0o600, flush: true });
  return { cancel: () => { try { unlinkSync(file); } catch (error) { if (!gone(error)) throw error; } } };
}

/** The company says what it owes, nothing included, and the stop may be decided. Written into the file that is there, never
 *  a new one: a claim cancelled meanwhile stays cancelled. False: there is no such claim any more. */
export function prepareStop(dir: string, nonce: string, owed?: Owed): boolean {
  if (!isNonce(nonce) || (owed && !PARCEL.test(owed.name)) || existsSync(path.join(dir, REMOVED_FILE))) return false;
  const claim = readStop(fileOf(dir, nonce));
  if (claim?.stop !== nonce || typeof claim.at !== 'number') return false;
  if (!claim.waits) return !owed; // it may be the removal mark at any moment, so nothing is written into it
  let fd: number;
  try { fd = openSync(fileOf(dir, nonce), 'r+'); } catch (error) { if (gone(error)) return false; throw error; }
  try {
    const mark: StopMark = { at: claim.at, stop: nonce, ...(owed ? { owed } : {}) };
    ftruncateSync(fd, 0);
    writeSync(fd, `${JSON.stringify(mark)}\n`, 0, 'utf8');
    fsyncSync(fd);
  } finally { closeSync(fd); }
  return true;
}

/** This very stop is decided, by whichever app was first. */
export function stopDecided(dir: string, nonce: unknown): boolean {
  try { return isNonce(nonce) && readStop(path.join(dir, REMOVED_FILE))?.stop === nonce; } catch { return false; }
}

/** The claim stands, and its company has not said yet what it owes. */
export function stopWaits(dir: string, nonce: unknown): boolean {
  try { return isNonce(nonce) && readStop(fileOf(dir, nonce))?.waits === true; } catch { return false; }
}

/** The one step. A file cut off while it was written says no stop, so it decides none. */
export function decideStop(dir: string, nonce: string): boolean {
  if (stopDecided(dir, nonce)) return true;
  try {
    const mark = readStop(fileOf(dir, nonce));
    if (mark?.stop !== nonce || mark.waits) return false;
    linkSync(fileOf(dir, nonce), path.join(dir, REMOVED_FILE));
  } catch { return stopDecided(dir, nonce); }
  try { persistChanges([], [dir]); } catch { /* it is decided: from now on every app here reads it */ }
  return true;
}

/** The mark again, without the debt. Whole or not at all: a company put back from the bin is known by its time. */
function settle(dir: string, mark: Partial<StopMark>): void {
  const { owed: _, ...rest } = mark;
  const file = path.join(dir, REMOVED_FILE);
  const temp = `${file}.${randomBytes(12).toString('hex')}.tmp`;
  try {
    writeFileSync(temp, `${JSON.stringify(rest)}\n`, { flag: 'wx', mode: 0o600, flush: true });
    renameSync(temp, file);
  } catch (error) { rmSync(temp, { force: true }); throw error; }
}

/** A PC of the company has the goodbye and passes it on: nobody else has to be told from here. */
export function goodbyeHeard(dir: string, nonce: string): void {
  const mark = readStop(path.join(dir, REMOVED_FILE));
  if (mark?.stop === nonce && mark.owed) settle(dir, mark);
}

/** Before a stopped company's folder goes: what it still owes lies in `leaving`, where any Autark on this PC tells it. Throws
 *  while that cannot be written, with the debt still in the mark; done twice, it is told twice, and heard once. */
export function handOver(dir: string, leaving: string): void {
  const mark = readStop(path.join(dir, REMOVED_FILE));
  if (!mark) return;
  if (mark.owed && PARCEL.test(mark.owed.name) && mark.owed.parcel) {
    mkdirSync(leaving, { recursive: true });
    const file = path.join(leaving, mark.owed.name);
    const temp = `${file}.${randomBytes(12).toString('hex')}.tmp`;
    try {
      writeFileSync(temp, `${JSON.stringify(mark.owed.parcel)}\n`, { flag: 'wx', mode: 0o600, flush: true });
      renameSync(temp, file);
    } catch (error) { rmSync(temp, { force: true }); throw error; }
    persistChanges([], [leaving]);
  }
  if (mark.owed) settle(dir, mark);
  clearStops(dir); // the same file under its other name: the key in it does not go into the bin
}
