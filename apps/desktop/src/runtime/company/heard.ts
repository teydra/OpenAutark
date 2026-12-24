// What this PC heard about removals and new devices, and when, by its own clock (24.12.2026). The time in a removal or a row is
// the word of whoever signed it; whether something came before a device was out goes by the time it was heard here:
// - a removal does not stand when one of those whose word it is was out by the time it was heard ('late'). It is not told on,
//   by none of the ways a removal goes (state.ts said, index.ts relay, devices/sync/lists.ts and serve.ts). Who hears a removal
//   signed again hears all who signed it on the way, and when the teller heard it (state.ts RemovalWord). Whoever signs a word
//   answers for it: what it says about whose word it was comes beside its own signature, never in its place;
// - the end of a device that came as a plain line of the sync, signed by nobody (a goodbye to one PC goes on that way), follows
//   the same rule by who sent it: it is not told on once that one turns out to have been out (toldLate);
// - a device goes with the one that brought it when that one was out by the time the row was heard (state.ts endBrought).
// From when a device was out is the earliest time of a removal of it that this PC heard of, also where a later one is kept.
// Owns: kv 'company'/'heard' (per key of a kept removal), 'company'/'brought' and 'company'/'ended' (per device), which an app from
// before does not read; where a note is missing (kept by such an app), the time in the removal counts. Never: applies or signs anything.

import type { Db } from '../db/database.ts';
import type { DeviceEntry, Numbers } from '../numbers/types.ts';
import { KvRepo } from '../store/kv.ts';
import type { Removal } from '../../shared/company/index.ts';
import { isBack, liveDevice } from './rules.ts';

const NS = 'company';
/** So many devices keep a note of who brought or ended them, the latest; of an older one nothing is taken back. */
const MAX_BROUGHT = 512;

/** What is known about a kept removal beside itself. */
export interface Heard {
  /** When it was heard, by the clock of whoever heard it first of those who told it on. */
  at: number;
  /**
   * Whose word it is, where the kept removal alone does not say it: as each signed it on its way here, the latest first; that of
   * another device, where this one was taken out for having been brought by it.
   */
  words?: Removal[];
  /** The device was out from here on, before the time its kept removal has. */
  since?: number;
  /** The time of the removal this is about: an app from before may have put another one in its place. */
  of?: number;
  /** Who told `at`, and when that was here. */
  told?: { by: string; at: number };
}

/** Who brought a device into the list here (the keys of all who signed for it) or ended it by a line of the sync, and when. */
export interface Brought { by: string[]; at: number }

/** The signed removals kept here, the latest first. */
export const removalsOf = (db: Db): Removal[] => new KvRepo(db).get<Removal[]>(NS, 'removals') ?? [];

/** The removals kept here with what is known about them, as they are now. */
export class HeardList {
  readonly removals: Removal[];
  private readonly db: Db;
  private readonly numbers: Numbers | undefined;
  private readonly notes: Record<string, Heard>;
  constructor(db: Db, numbers: Numbers | undefined) {
    this.db = db;
    this.numbers = numbers;
    this.removals = removalsOf(db);
    const kept = new Map(this.removals.map((one) => [one.key, one.at]));
    this.notes = Object.fromEntries(Object.entries(new KvRepo(db).get<Record<string, Heard>>(NS, 'heard') ?? {}).filter(([key, note]) => note.of === kept.get(key)));
  }

  of(key: string): Removal | undefined { return this.removals.find((one) => one.key === key); }
  note(key: string): Heard | undefined { return this.notes[key]; }

  /** From when on the device of this removal was out. */
  since(removal: Removal): number { return Math.min(removal.at, this.notes[removal.key]?.since ?? removal.at); }

  /** The removal that has the device with this key out now, and stands: not one it came back after. */
  out(key: string, seen?: ReadonlySet<string>): Removal | undefined {
    const removal = this.of(key);
    const back = removal && this.numbers && (liveDevice(this.numbers, key) || isBack(this.numbers, key, removal.at));
    return removal && !back && !this.late(removal, this.notes[key], seen) ? removal : undefined;
  }

  /** Whether a removal, heard as `heard` says, is the word of a device that was out by then. A device's word about itself is not. */
  late(removal: Removal, heard: Heard | undefined = this.notes[removal.key], seen: ReadonlySet<string> = new Set()): boolean {
    if (seen.has(removal.key)) return false; // two that took each other out: this one is being asked about
    const next = new Set([...seen, removal.key]);
    const after = (key: string, at: number): boolean => {
      const out = key === removal.key ? undefined : this.out(key, next);
      return out !== undefined && at > this.since(out);
    };
    return (heard?.words ?? [removal]).some((word) => after(word.by, heard?.at ?? removal.at)) || (heard?.told !== undefined && after(heard.told.by, heard.told.at));
  }

  /** Writes down what is known about a kept removal; notes of removals not kept any more go. */
  write(removal: Removal, heard: Heard): void {
    const kept = new Set(removalsOf(this.db).map((one) => one.key));
    const next = Object.fromEntries(Object.entries({ ...this.notes, [removal.key]: { ...heard, of: removal.at } }).filter(([one]) => kept.has(one)));
    new KvRepo(this.db).set(NS, 'heard', next, Date.now());
  }
}

/** Whether the device with this key was taken out here by a word that does not stand: others do not hear of it from here. */
export function endedLate(db: Db, numbers: Numbers, key: string | undefined): boolean {
  const list = new HeardList(db, numbers);
  const removal = key ? list.of(key) : undefined;
  return !liveDevice(numbers, key) && (removal ? list.late(removal) : toldLate(db, list, key));
}

/**
 * Whether this device is out here by another device's signed word: that travels signed only (state.ts message), so that
 * who hears it can tell whose it was; an unsigned line of the lists or the sync would make it the word of whoever sends it.
 * One that came as such a line goes on as one, unless it does not stand.
 */
export function endedByOther(db: Db, numbers: Numbers, key: string | undefined, selfKey: string | undefined): boolean {
  const list = new HeardList(db, numbers);
  const removal = key ? list.of(key) : undefined;
  return !liveDevice(numbers, key) && (removal ? (list.note(removal.key)?.words ?? [removal]).some((word) => word.by !== selfKey) : toldLate(db, list, key));
}

const endedOf = (db: Db): Record<string, Brought> => new KvRepo(db).get<Record<string, Brought>>(NS, 'ended') ?? {};

/** The device with key `key` ended here now by a line of the sync, sent by the device `by`. */
export const noteEnded = (db: Db, key: string, by: string, now: number): void => {
  new KvRepo(db).set(NS, 'ended', latest(endedOf(db), key, { by: [by], at: now }), now);
};

/** Whether such a line is all that ended it here, and its sender was out by then. */
function toldLate(db: Db, list: HeardList, key: string | undefined): boolean {
  const note = key ? endedOf(db)[key] : undefined;
  return note !== undefined && note.by.some((by) => { const out = list.out(by); return out !== undefined && note.at > list.since(out); });
}

/** Whether the device with row id `ref` is out here: the end of another one in a line of its making is not taken; signed it still is. */
export function madeByOut(db: Db, numbers: Numbers, ref: string): boolean {
  const key = numbers.deviceByRef(ref)?.key;
  return key !== undefined && new HeardList(db, numbers).out(key) !== undefined;
}

const latest = (notes: Record<string, Brought>, key: string, note: Brought): Record<string, Brought> =>
  Object.fromEntries([[key, note] as const, ...Object.entries(notes).filter(([one]) => one !== key).sort(([, a], [, b]) => b.at - a.at).slice(0, MAX_BROUGHT - 1)]);

export const broughtOf = (db: Db): Record<string, Brought> => new KvRepo(db).get<Record<string, Brought>>(NS, 'brought') ?? {};

/** The device with key `key` came into the list here now, on the word of the devices `by`. */
export function noteBrought(db: Db, numbers: Numbers, key: string, by: readonly string[], now: number): void {
  const at = Math.max(now, liveDevice(numbers, key)?.addedAt ?? 0); // later than now only where this clock runs behind (addedInTime)
  new KvRepo(db).set(NS, 'brought', latest(broughtOf(db), key, { by: [...new Set(by)], at }), Date.now());
}

/**
 * The devices in the list that go with the one with key `key`, out since `since`: all who brought them were it or go with it
 * too, and they came after that. Not one paired here since, nor a `spared` one and what only that one brought.
 */
export function broughtBy(db: Db, numbers: Numbers, key: string, since: number, spared: (key: string) => boolean = () => false): string[] {
  const all = Object.entries(broughtOf(db)).filter(([one, note]) => note.at > since && !spared(one) && (liveDevice(numbers, one)?.addedAt ?? Infinity) <= note.at);
  const out = new Set([key]);
  for (let before = 0; before !== out.size;) {
    before = out.size;
    for (const [one, note] of all) if (note.by.every((by) => out.has(by))) out.add(one);
  }
  out.delete(key);
  return [...out];
}

/**
 * `entry` with a time it can have been added at: not after `now` – a row dated ahead would outlast every removal made until
 * then. Only as late as it takes to come after the removal it brings the device back from, should this clock run behind.
 */
export function addedInTime(db: Db, numbers: Numbers, entry: DeviceEntry, now: number | undefined): DeviceEntry {
  if (now === undefined || entry.addedAt <= now || entry.removedAt !== undefined) return entry;
  const ends = entry.key ? [...removalsOf(db).filter((one) => one.key === entry.key).map((one) => one.at), ...numbers.devices({ withRemoved: true }).filter((one) => one.key === entry.key).map((one) => one.removedAt ?? 0)] : [];
  return { ...entry, addedAt: Math.min(entry.addedAt, Math.max(now, ...ends.map((at) => at + 1))) };
}
