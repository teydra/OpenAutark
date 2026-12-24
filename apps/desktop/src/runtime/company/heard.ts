// What this PC heard about removals and new devices, and when, by its own clock (24.12.2026). The time in a removal or a row is
// the word of whoever signed it; whether something came before a device was out goes by the time it was heard here:
// - a removal does not stand when one of those whose word it is was out by the time it was heard ('late'). It is not told on,
//   by none of the ways a removal goes (state.ts said, index.ts relay, devices/sync/lists.ts and serve.ts). Who hears a removal
//   signed again hears all who signed it on the way, and when the teller heard it (state.ts RemovalWord). Whoever signs a word
//   answers for it: what it says about whose word it was comes beside its own signature, never in its place;
// - the end of a device that came as a plain line of the sync, signed by nobody (a goodbye to one PC goes on that way), follows
//   the same rule by who sent it: it is not told on once that one turns out to have been out (toldLate);
// - of two that took each other out, the word that was heard first stands, also where one of them has a device it brought in say it;
// - a device goes with the one that brought it when that one was out by the time the row was heard (state.ts endBrought).
// From when a device was out is the time of the earliest signed removal of it that this PC heard of, also where a later one is
// kept: that one is kept beside it and told on with it (Heard.first), never as a bare time that nobody signed. None counts from
// before the device whose word it is was there itself (HeardList.from): a time from before that is made up.
// Owns: kv 'company'/'heard' (per key of a kept removal), 'company'/'brought' and 'company'/'ended' (per device), which an app from
// before does not read; where a note is missing (kept by such an app), the time in the removal counts. Never: applies or signs anything.

import type { Db } from '../db/database.ts';
import type { DeviceEntry, Numbers } from '../numbers/types.ts';
import { KvRepo } from '../store/kv.ts';
import type { Removal } from '../../shared/company/index.ts';
import { isBack, liveDevice } from './rules.ts';

const NS = 'company';
/** How far another device's clock may be off. */
export const SKEW_MS = 5 * 60_000;
/** So many devices keep a note of who brought or ended them, the latest; of an older one nothing is taken back. */
const MAX_BROUGHT = 512;
/** So many devices are looked at to say who brought those whose word a removal is. */
const MAX_ORIGINS = 16;

/** What is known about a kept removal beside itself. */
export interface Heard {
  /** When it was heard, by the clock of whoever heard it first of those who told it on. */
  at: number;
  /**
   * Whose word it is, where the kept removal alone does not say it: as each signed it on its way here, the latest first; that of
   * another device, where this one was taken out for having been brought by it.
   */
  words?: Removal[];
  /** The earliest removal it was out by, where that is before the kept one: of it, or of the one it went with. */
  first?: Dated;
  /** The time of the removal this is about: an app from before may have put another one in its place. */
  of?: number;
  /** Who told `at`, and when that was here. */
  told?: { by: string; at: number };
  /** Who brought those whose word it is, as that one says: this PC may have them from the lists alone, or not at all (cameWith). */
  brought?: Record<string, Brought>;
}

/** A signed removal with when it was heard and whose word it was. */
export interface Dated extends Pick<Heard, 'at' | 'words'> { removal: Removal }

/**
 * Who brought a device into the list here (the keys of all who signed for it) or ended it by a line of the sync, and when.
 * `sure`: by a row they signed, or kept on the word of one who stands for it; not by the sync or the lists alone, where who
 * sends it may have it from the very PC that asks. `told`: for one of those, what the one in `by` said since of where it has
 * it from (0: it took it in itself, or long ago).
 */
export interface Brought { by: string[]; at: number; sure?: boolean; told?: Omit<Brought, 'told'> | 0 }

/** The signed removals kept here, the latest first. */
export const removalsOf = (db: Db): Removal[] => new KvRepo(db).get<Removal[]>(NS, 'removals') ?? [];

type Lates = Map<string, boolean>;

/** The removals kept here with what is known about them, as they were when this list was made. */
export class HeardList {
  readonly removals: Removal[];
  private readonly db: Db;
  private readonly numbers: Numbers | undefined;
  private readonly notes: Record<string, Heard>;
  /** Which of the kept ones are late, each worked out once; one being asked about counts as standing. */
  private readonly lates: Lates = new Map();
  private readonly gones = new Map<string, Removal | undefined>();
  private added?: Map<string, number>;
  constructor(db: Db, numbers: Numbers | undefined) {
    this.db = db;
    this.numbers = numbers;
    this.removals = removalsOf(db);
    const kept = new Map(this.removals.map((one) => [one.key, one.at]));
    this.notes = Object.fromEntries(Object.entries(new KvRepo(db).get<Record<string, Heard>>(NS, 'heard') ?? {}).filter(([key, note]) => note.of === kept.get(key)));
  }

  of(key: string): Removal | undefined { return this.removals.find((one) => one.key === key); }
  note(key: string): Heard | undefined { return this.notes[key]; }

  /** The time a removal counts from, with the `words` known of it: the one in it, but none from before the device whose word it was first was there. */
  from(removal: Removal, words: readonly Removal[] = [removal]): number {
    if (!this.added) {
      this.added = new Map();
      for (const { key, addedAt } of this.numbers?.devices({ withRemoved: true }) ?? []) if (key) this.added.set(key, Math.min(addedAt, this.added.get(key) ?? addedAt));
    }
    const by = words.filter((word) => word.key === removal.key).at(-1)?.by ?? removal.by;
    const again = this.of(by) !== undefined && !this.gone(by); // it was out and came back: when it first came is not known here
    return again ? removal.at : Math.max(removal.at, this.added.get(by) ?? 0);
  }

  /** From when on the device of this removal was out. By its own word alone: from when that was heard here, whatever time it gave. */
  since(removal: Removal, lates: Lates = this.lates): number {
    const note = this.notes[removal.key];
    const at = this.from(removal, note?.words);
    if (note?.first && !this.once(`${removal.key} first`, lates, () => this.judge(note.first!.removal, note.first, lates))) return Math.min(at, this.from(note.first.removal, note.first.words));
    const root = note?.words?.find((word) => word.key !== removal.key); // it went with another one, as the one who told it says
    if (root && this.knows(root) && this.out(root.key, lates)) return Math.min(at, this.from(root, note!.words));
    return removal.by === removal.key ? Math.max(at, note?.told?.at ?? note?.at ?? 0) : at;
  }

  /** The removal that has the device with this key out now, whether it stands or not: not one it came back after. */
  gone(key: string): Removal | undefined {
    if (!this.gones.has(key)) {
      const removal = this.of(key);
      const back = removal && this.numbers && (liveDevice(this.numbers, key) || isBack(this.numbers, key, removal.at));
      this.gones.set(key, back ? undefined : removal);
    }
    return this.gones.get(key);
  }

  /** The same, only where it stands. */
  out(key: string, lates: Lates = this.lates): Removal | undefined {
    const removal = this.gone(key);
    return removal && !this.once(key, lates, () => this.judge(removal, this.notes[key], lates)) ? removal : undefined;
  }

  /** Whether a removal, heard as `heard` says (else as noted here), is the word of a device that was out by then. A device's word about itself is not. */
  late(removal: Removal, heard?: Omit<Heard, 'of'>): boolean {
    return heard ? this.judge(removal, heard, new Map([[removal.key, false]])) : this.once(removal.key, this.lates, () => this.judge(removal, this.notes[removal.key], this.lates));
  }

  /** What `ask` finds, asked once; false for whoever asks meanwhile. */
  private once(name: string, lates: Lates, ask: () => boolean): boolean {
    if (!lates.has(name)) {
      lates.set(name, false);
      lates.set(name, ask());
    }
    return lates.get(name)!;
  }

  private judge(removal: Removal, heard: Omit<Heard, 'of'> | undefined, lates: Lates): boolean {
    const words = heard?.words ?? [removal];
    const after = (key: string, at: number): boolean => {
      const out = key === removal.key ? undefined : this.out(key, lates);
      return out !== undefined && at > this.since(out, lates) && at > this.heardAgainst(out, removal, words);
    };
    return words.some((word) => after(word.by, this.when(word, removal, heard))) || (heard?.told !== undefined && after(heard.told.by, heard.told.at));
  }

  /** What is kept here of this very removal, whoever signed it here: when it was heard. */
  private knows({ key, at }: Removal): { at: number } | undefined {
    const [kept, note] = [this.of(key), this.notes[key]];
    if (kept?.at === at) return note ?? kept;
    return note?.first?.removal.at === at ? note.first : undefined;
  }

  /** When a word kept with `removal` was heard. One about another device, which this one went with, was heard before this one was ended. */
  private when(word: Removal, removal: Removal, heard: Omit<Heard, 'of'> | undefined): number {
    const at = heard?.at ?? removal.at;
    if (word.key === removal.key) return at;
    const first = heard?.first;
    return Math.min(at, (first?.removal.key === word.key && first.removal.at === word.at ? first : this.knows(word))?.at ?? at);
  }

  /**
   * They took each other out: `out` has a signer of `removal` out, and is itself the word of the device `removal` is about or
   * of one that goes with that one. The time in it may be made up to come first, so it counts from when it was heard, and
   * that too is their word where they told it themselves. 0: it is not such a word.
   */
  private heardAgainst(out: Removal, removal: Removal, signed: readonly Removal[]): number {
    const note = this.notes[out.key];
    if (note?.told?.by === removal.key) return note.told.at;
    const came = this.cameWith(removal, signed, note?.brought, note?.told?.by);
    const theirs = (note?.words ?? [out]).filter((word) => word.by === removal.key || came.has(word.by));
    if (!theirs.length) return 0;
    const at = Math.max(...theirs.map((word) => this.when(word, out, note)));
    return note?.told && at < (came.get(note.told.by) ?? 0) ? note.told.at : at;
  }

  /**
   * What goes with the device of `removal` (broughtBy; not one whose word it is), and when each came in. What the teller says
   * about that (`told`) counts for a device this PC has from the lists of that very one alone (`teller`), and never makes it come
   * in later than noted here, and for one it does not know. A device it has without a note was here before: nobody makes it a new one.
   */
  private cameWith(removal: Removal, signed: readonly Removal[], told: Record<string, Brought> = {}, teller?: string): Map<string, number> {
    if (!this.numbers) return new Map();
    const own = broughtOf(this.db);
    const known = new Set(this.numbers.devices({ withRemoved: true }).map((device) => device.key));
    const says = Object.entries(told).filter(([key]) => (own[key] ? hadFrom(own[key], teller) : !known.has(key)));
    const notes = { ...own, ...Object.fromEntries(says.map(([key, note]) => [key, { ...note, at: Math.min(note.at, own[key]?.at ?? note.at) }])) };
    const gone = broughtBy(this.db, this.numbers, removal.key, this.from(removal, signed), (key) => signed.some((word) => word.by === key), notes);
    return new Map(gone.map((key) => [key, notes[key].at]));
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
export function noteBrought(db: Db, numbers: Numbers, key: string, by: readonly string[], now: number, sure = false): void {
  const at = Math.max(now, liveDevice(numbers, key)?.addedAt ?? 0); // later than now only where this clock runs behind (addedInTime)
  new KvRepo(db).set(NS, 'brought', latest(broughtOf(db), key, { by: [...new Set(by)], at, ...(sure ? { sure } : {}) }), Date.now());
}

/** Whether a device came from the lists or the sync of the device `from`, and by nothing else. */
const hadFrom = (note: Brought, from: string | undefined): boolean => !note.sure && note.by.length === 1 && note.by[0] === from;

/** What `from` says (`listed`) of the devices this PC has from it alone: where it has them from itself. Who hears of a removal from here needs that (standsFor). */
export function noteTold(db: Db, from: string, listed: unknown): void {
  const brought = broughtOf(db);
  const next = Object.fromEntries(Object.entries(brought).map(([key, note]) => {
    const told = hadFrom(note, from) ? listedAs(listed, key) : undefined;
    return [key, told === undefined ? note : { ...note, told }];
  }));
  if (JSON.stringify(next) !== JSON.stringify(brought)) new KvRepo(db).set(NS, 'brought', next, Date.now());
}

/** This PC takes a device out itself at `at`: what is noted here came in before that, also where its clock is behind the one that dated the row. */
export function noteBefore(db: Db, at: number): void {
  const notes = Object.entries(broughtOf(db));
  if (notes.some(([, note]) => note.at > at)) new KvRepo(db).set(NS, 'brought', Object.fromEntries(notes.map(([key, note]) => [key, { ...note, at: Math.min(note.at, at) }])), Date.now());
}

/** How one that tells of a removal lists the device `key` (state.ts listed); undefined: not, or not in a way that can be read. */
function listedAs(listed: unknown, key: string): Omit<Brought, 'told'> | 0 | undefined {
  const had = listed && typeof listed === 'object' && Object.hasOwn(listed, key) ? (listed as Record<string, unknown>)[key] : undefined;
  if (had === 0) return 0;
  const { at, by, sure } = (had ?? {}) as Partial<Brought>;
  if (!Number.isSafeInteger(at) || !Array.isArray(by) || !by.length || by.length > MAX_ORIGINS || by.some((one) => typeof one !== 'string' || one.length > 64)) return undefined;
  return { by, at: at!, ...(sure === true ? { sure } : {}) };
}

/** Who brought the devices `keys`, and those who did, as one that tells of a removal lists them (state.ts listed). */
export function originsOf(listed: unknown, keys: readonly string[], now: number): Record<string, Brought> | undefined {
  const all = new Set(keys);
  const found: Array<[string, Brought]> = [];
  for (const key of all) {
    const had = listedAs(listed, key);
    if (!had) continue;
    found.push([key, { by: had.by, at: Math.min(had.at, now) }]);
    for (const one of had.by) if (all.size < MAX_ORIGINS) all.add(one);
  }
  return found.length ? Object.fromEntries(found) : undefined;
}

/**
 * The devices that go with the one with key `key`, out since `since`: all who brought them were it or go with it too, and
 * they came after that. Not one paired here since, nor a `spared` one and what only that one brought. Those that are out
 * already are among them: what they brought goes too, whichever removal comes first.
 */
export function broughtBy(db: Db, numbers: Numbers, key: string, since: number, spared: (key: string) => boolean = () => false, brought = broughtOf(db)): string[] {
  const notes = Object.entries(brought).filter(([one, note]) => note.at > since && !spared(one));
  const out = new Set([key]);
  for (let before = 0; before !== out.size;) {
    before = out.size;
    for (const [one, note] of notes) if (note.by.every((by) => out.has(by)) && !out.has(one) && addedLast(numbers, one) <= note.at) out.add(one);
  }
  out.delete(key);
  return [...out];
}

const addedLast = (numbers: Numbers, key: string): number =>
  liveDevice(numbers, key)?.addedAt ?? Math.max(...numbers.devices({ withRemoved: true }).map((one) => (one.key === key ? one.addedAt : -Infinity)));

/**
 * Whether a PC that tells of a removal at `since` stands for a device it lists like `had`: it had it before; or it has it
 * since on the signed word of others, or from one of those whose word the removal is (`whose`), and none of them is among
 * `not`: the device taken out, what goes with it, and the PC that hears this – else two PCs would keep it for each other.
 * One of `whose` may have it from the lists too, and since: what it said of that counts (`told`). Undefined: that is not known yet.
 */
export function standsFor(had: unknown, since: number, whose: ReadonlySet<string>, not: ReadonlySet<string>): boolean | undefined {
  if (had === 0) return true;
  const { at, by, sure, told } = (had ?? {}) as Partial<Brought>;
  if (typeof at === 'number' && at <= since) return true;
  if (!Array.isArray(by) || !by.length || by.some((one) => not.has(one))) return false;
  if (sure === true) return true;
  if (!by.every((one) => whose.has(one))) return false;
  return told === undefined ? undefined : standsFor(told && { ...told, told: undefined }, since, whose, not);
}

/**
 * `entry` with a time it can have been added at: not after `now` (two clocks are never quite the same: SKEW_MS) – a row dated
 * ahead would outlast every removal made until then. Only as late as it takes to come after the removal it brings the device back from, should this clock run behind.
 */
export function addedInTime(db: Db, numbers: Numbers, entry: DeviceEntry, now: number | undefined): DeviceEntry {
  if (now === undefined || entry.addedAt <= now + SKEW_MS || entry.removedAt !== undefined) return entry;
  const ends = entry.key ? [...removalsOf(db).filter((one) => one.key === entry.key).map((one) => one.at), ...numbers.devices({ withRemoved: true }).filter((one) => one.key === entry.key).map((one) => one.removedAt ?? 0)] : [];
  return { ...entry, addedAt: Math.min(entry.addedAt, Math.max(now, ...ends.map((at) => at + 1))) };
}
