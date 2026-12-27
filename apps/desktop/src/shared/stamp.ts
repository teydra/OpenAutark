// identity-sync §3.1 / §3.5 (owner 29.11.2026): every new synced thing's id and every change's version is a stamp
// `u.d.c` – the user's number, the device's number and that user's counter on that device, e.g. `1.3.58` = user 1 (the
// CEO) on device 3, his 58th entry there. Two offline devices never give the same stamp. Device 0 means "before numbering"
// (the one-time converter's `author.0.k`). Stored and sent as TEXT, used as-is by chats, tools and the AI – no prefix, no
// translation table. Old ids (`ch_…`, `task_…`, `msg_…`) stay valid forever next to stamps.
// The version vector (§3.5) is keyed by a stamp's source `u.d`: "from user u on device d I have everything up to c".
// Owns: the stamp's shape and its parts (the version order: runtime/devices/sync/apply.ts newer). Never: hands out counters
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

/** The sources (`u.d`) that moved with these stamps, each once: a stamp keeps its counter, so they say it for every id of theirs, also one that is no row here. */
export function movedSources(ids: Iterable<readonly [from: string, to: string]>): Array<[from: string, to: string]> {
  const sourceOf = (id: string): string => id.slice(0, id.lastIndexOf('.'));
  return [...new Map([...ids].map(([from, to]): [string, string] => [sourceOf(from), sourceOf(to)]))];
}

/** The way from an id to the one it has after its user and PC took other numbers (`sources`: "1.1" → "1.6"); its counter stays, and any other text comes back as it is. */
export function stampMover(sources: Iterable<readonly [from: string, to: string]>): (id: string) => string {
  const by = new Map(sources);
  return (id) => {
    const at = parseStamp(id);
    const source = at && by.get(`${at.user}.${at.device}`);
    return source ? `${source}.${at.counter}` : id;
  };
}

/** Whether `value` is a stamp. */
export const isStamp = (value: unknown): value is Stamp => parseStamp(value) !== undefined;
