// identity-sync §3.1 / §3.5 (owner 29.11.2026): every new synced thing's id and every change's version is a stamp
// `u.d.c` – the user's number, the device's number and that user's counter on that device, e.g. `1.3.58` = user 1 (the
// CEO) on device 3, his 58th entry there. Two offline devices never give the same stamp. Device 0 means "before numbering"
// (the one-time converter's `author.0.k`). Stored and sent as TEXT, used as-is by chats, tools and the AI – no prefix, no
// translation table. Old ids (`ch_…`, `task_…`, `msg_…`) stay valid forever next to stamps.
// The version vector (§3.5) is keyed by a stamp's source `u.d`: "from user u on device d I have everything up to c".
// Owns: the stamp's shape, its parts, its source key and the version order. Never: hands out counters
// (runtime/numbers – the one place a device's counter lives) or I/O.

/** A stamp `u.d.c` (text). */
export type Stamp = string;

/** The parts of a stamp. */
export interface StampParts { user: number; device: number; counter: number }

/** A stamp's shape: three plain decimal numbers; user and device from 0, the counter from 1. */
export const STAMP_PATTERN = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.([1-9]\d{0,14})$/;

/** The stamp of these parts. Throws on parts that are not whole numbers in range (a bug, never data). */
export function stampOf(parts: StampParts): Stamp {
  const { user, device, counter } = parts;
  const ok = (n: number, min: number) => Number.isSafeInteger(n) && n >= min;
  if (!ok(user, 0) || !ok(device, 0) || !ok(counter, 1)) throw new Error(`not a stamp: ${user}.${device}.${counter}`);
  return `${user}.${device}.${counter}`;
}

/** The parts of a stamp; undefined for anything else (an old id, a typo). */
export function parseStamp(value: unknown): StampParts | undefined {
  if (typeof value !== 'string') return undefined;
  const match = STAMP_PATTERN.exec(value);
  if (!match) return undefined;
  return { user: Number(match[1]), device: Number(match[2]), counter: Number(match[3]) };
}

/** Whether `value` is a stamp. */
export const isStamp = (value: unknown): value is Stamp => parseStamp(value) !== undefined;

/** A stamp's source – the version vector's key `u.d`. */
export function sourceOf(stamp: Stamp): string | undefined {
  const parts = parseStamp(stamp);
  return parts ? `${parts.user}.${parts.device}` : undefined;
}

/** A change's version: its stamp, its time and its logical time (`l`; none – from before 23.1.110 –: its `at`). */
export interface Versioned { at: number; v: Stamp; l?: number }

/** A version's logical time: `l`, or for a version from before 23.1.110 its `at`. */
export const logicalOf = (version: Versioned): number => (typeof version.l === 'number' ? version.l : version.at);

/**
 * The version order of two changes of one unit (§3.5 "Conflict"; 23.1.110, 11.12.2026): the larger logical time wins,
 * then the newer `at`, then the larger stamp (user, then device, then counter, as numbers). A local change takes one more
 * than the largest logical time its device holds (units.ts nextLogical) – so a successor always wins, and of two changes
 * made apart the one made knowing more of the company's changes does: a PC that comes back and writes its old copy
 * never rolls back what the others changed meanwhile, however late its clock says it wrote. One total order, so every
 * device agrees. Negative: `a` is older; 0: the same change.
 */
export function compareVersions(a: Versioned, b: Versioned): number {
  const logical = logicalOf(a) - logicalOf(b);
  if (logical !== 0) return logical < 0 ? -1 : 1;
  if (a.at !== b.at) return a.at < b.at ? -1 : 1;
  const x = parseStamp(a.v);
  const y = parseStamp(b.v);
  if (!x || !y) return a.v === b.v ? 0 : a.v < b.v ? -1 : 1;
  return x.user - y.user || x.device - y.device || x.counter - y.counter;
}
