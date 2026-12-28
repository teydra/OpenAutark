// Whether a file still has room on this PC. 26.12.2026: no file is "too large" any more because of a fixed number (an upload
// ended at 300 MB, a file taken by its path at 4 GB, with half the disk free); what counts is the room there is. ROOM_KEPT
// stays free of it: a disk filled to its last byte would stop the company's own database.
// Owns: the free bytes of a disk, bytes in words, and what a person reads when a file has no room.
// Never: reserves room (two large files at once are told apart by their writes), or deletes anything.

import { stat, statfs } from 'node:fs/promises';
import path from 'node:path';
import { WorkforceError } from '../../shared/errors.ts';

/** What a coming file leaves free on the disk. */
const ROOM_KEPT = 300 * 1024 * 1024;
/** Files up to this size are stored without a look at the disk, also into the room kept free: they are a day's work, not what fills it. */
const ALWAYS_TAKEN = 25 * 1024 * 1024;

export type FreeBytes = (dir: string) => Promise<number | undefined>;

/** Free bytes on the disk of `dir` (its nearest existing folder); undefined when the system does not say. */
export const freeBytes: FreeBytes = async (dir) => {
  let probe = dir;
  while (!await stat(probe).catch(() => undefined)) { const up = path.dirname(probe); if (up === probe) return undefined; probe = up; }
  try { const disk = await statfs(probe); return Number(disk.bavail) * Number(disk.bsize); } catch { return undefined; }
};

/** Bytes in words ("1.4 GB", "820 MB"). */
export function sizeText(bytes: number): string {
  const gb = bytes / 1024 ** 3;
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

/** A file on its way: `size` once it is known whole, `here` what of it lies on this disk already. */
export interface ComingFile { name: string; size?: number; here?: number }

/** Refuses a file whose next `bytes` (all that is still to come, when its size is known) would go into the room kept free. */
export async function checkRoom(dir: string, file: ComingFile, bytes: number, free: FreeBytes = freeBytes): Promise<void> {
  const here = file.here ?? 0;
  if (Math.max(file.size ?? 0, here + bytes) <= ALWAYS_TAKEN) return;
  const left = await free(dir);
  if (left === undefined) return;
  const room = left - ROOM_KEPT;
  if (Math.max((file.size ?? 0) - here, bytes) > room) throw noRoom(file, here + room);
}

/** The refusal a person reads (the page shows at most 120 characters of it). `room`: how large this file could be here. */
export function noRoom(file: ComingFile, room = 0): WorkforceError {
  const name = file.name.length > 40 ? `${file.name.slice(0, 36)}…` : file.name;
  return new WorkforceError('bad_request', file.size !== undefined && room >= 1024 ** 2
    ? `The PC has room for ${sizeText(room)}, and ${name} has ${sizeText(file.size)}.`
    : `The PC has no more room for ${name}.`);
}

/** A write that failed because the disk is full. */
export const diskFull = (error: unknown): boolean => (error as NodeJS.ErrnoException | undefined)?.code === 'ENOSPC';
