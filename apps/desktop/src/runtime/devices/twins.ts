// Which rows of the devices list are one and the same device (2.1.163, 22.12.2026). A phone that is installed again, or that
// got a second place in a company it already had, came in under a new key and stood there twice. Two rows are one device
// when they carry the same device mark (marks.ts), belong to one person and are of one kind – never because of a name: two
// phones of one model have the same name, and one phone two people use has two rows on purpose. The one exception is a row
// no phone ever used and that can never say a mark (neverTaken): there the name only tells which row its phone does use.
// Which of them stays is read from use, not from age: the one the device linked with last. The others go only when it is
// plain that the device no longer uses them; where that is not plain, both stay – a row too many is a blemish, a real device
// cut off is a loss.
// Owns: this decision. Never: storage, links or removing (marks.ts).

/** A live row of the devices list, as this decision needs it. */
export interface TwinRow {
  key: string;
  user: number;
  kind: 'pc' | 'phone';
  /** Its name in the list; it counts only for a row that was never used (neverTaken). */
  name?: string;
  addedAt: number;
  /** The device mark kept for this key; a row without one is nobody's twin. */
  mark?: string;
  /** When that mark was said, by this PC's clock (the others tell its age): the order the rows came in where the clocks of the PCs that made them differ. */
  saidAt?: number;
  /** When it was last known to be linked with a PC of the company, a phone: when that link began; missing: never that is known. */
  linkedAt?: number;
  /** When it was last seen, for a row from before links were kept and for a phone's link that looks open: that speaks for the row (it was in use), never against another. */
  seenAt?: number;
  /** When this PC first heard of it, by its own clock: `addedAt` is from the clock of the PC that let the device in. */
  knownAt?: number;
  /** Linked with this PC now. */
  online?: boolean;
  /** This PC itself: never ended from here. */
  self?: boolean;
}

/** The row with key `end` goes, the one with key `into` stays. */
export interface Merge { end: string; into: string }

/**
 * How long a phone may still turn up on its old row once the new one exists, and how long after a row was made a new link of
 * the other one shows that the new one was dropped. A PC gets no such time: two PCs copied from one disk look alike, and
 * both go on linking.
 */
export const SETTLE_MS = 10 * 60_000;
/** How long a row without a mark may wait for its first link before it counts as one no phone ever took. */
export const UNUSED_MS = 24 * 60 * 60_000;

/** Whether `old` is a row the device has left for `kept`, which it links with now. */
function left(old: TwinRow, kept: TwinRow): boolean {
  if (old.self || old.online || kept.linkedAt === undefined) return false;
  const used = Math.max(old.linkedAt ?? 0, old.seenAt ?? 0);
  if (used) {
    // the time to settle is for the older row only: a link that died unnoticed (a PC asleep) makes that one look used now
    const older = old.addedAt <= kept.addedAt && (old.saidAt ?? 0) <= (kept.saidAt ?? 0);
    const since = Math.min(kept.addedAt, kept.saidAt ?? Infinity); // a clock that runs ahead does not make it newer
    return used < kept.linkedAt && used <= since + (old.kind === 'phone' && older ? SETTLE_MS : 0);
  }
  // never used: made before the one in use, as this PC saw it too, or known long enough while the device went on with the one it had
  if (old.addedAt <= kept.addedAt && (old.knownAt ?? -1) < (kept.knownAt ?? 0)) return true;
  return kept.linkedAt > Math.max(old.addedAt, old.knownAt ?? 0) + SETTLE_MS;
}

/**
 * Rows left from before marks (23.12.2026): when a phone paired with one company, each other company of its person made a
 * second row for it, under a key it threw away. No link ever comes from such a row, so no mark either. It goes when nothing
 * linked with it for a day, while that person's phone of the same name, whose mark is known, is in use. Only a PC that was in
 * the company when the row was made decides it: a newer one may not have heard of a link from before.
 */
function neverTaken(rows: readonly TwinRow[]): Merge[] {
  const since = rows.find((row) => row.self)?.addedAt ?? Infinity;
  const phones = rows.filter((row) => row.kind === 'phone').sort((a, b) => (a.key < b.key ? -1 : 1));
  const used = phones.filter((row) => row.mark && row.name && row.linkedAt !== undefined)
    .sort((a, b) => b.linkedAt! - a.linkedAt! || (a.key < b.key ? -1 : 1));
  const out: Merge[] = [];
  for (const old of phones) {
    if (old.mark || old.online || old.linkedAt !== undefined || old.seenAt !== undefined || old.addedAt < since) continue;
    const kept = used.find((row) => row.user === old.user && row.name === old.name);
    if (kept && kept.linkedAt! > Math.max(old.addedAt, old.knownAt ?? 0) + UNUSED_MS) out.push({ end: old.key, into: kept.key });
  }
  return out;
}

/** The rows that end, each with the row that stays for the same device; the same answer on every PC that knows the same. */
export function mergesOf(rows: readonly TwinRow[]): Merge[] {
  const groups = new Map<string, TwinRow[]>();
  for (const row of rows) {
    if (!row.mark) continue;
    const id = `${row.kind}|${row.user}|${row.mark}`;
    groups.set(id, [...groups.get(id) ?? [], row]);
  }
  const out = neverTaken(rows);
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const [kept, ...others] = [...group].sort((a, b) => (b.linkedAt ?? -1) - (a.linkedAt ?? -1) || b.addedAt - a.addedAt || (a.key < b.key ? -1 : 1));
    for (const old of others) if (left(old, kept!)) out.push({ end: old.key, into: kept!.key });
  }
  return out;
}
