// What this PC heard about removals and new devices, and when, by its own clock (24.12.2026). The time in a removal or a row is
// the word of whoever signed it; whether something came before a device was out goes by the time it was heard here:
// - a removal does not stand when one of those whose word it is was out by the time it was heard ('late'). It is not told on,
//   by none of the ways a removal goes (state.ts said, index.ts relay, devices/sync/lists.ts and serve.ts). Who hears a removal
//   signed again hears all who signed it on the way, and when the teller heard it (state.ts RemovalWord). Whoever signs a word
//   answers for it: what it says about whose word it was comes beside its own signature, never in its place;
// - the end of a device that came as a plain line of the sync, signed by nobody (a goodbye to one PC goes on that way), follows
//   the same rule by who sent it: it is not told on once that one turns out to have been out (toldLate);
// - of two that took each other out, the word that was heard first stands, also where one of them has a device it brought in say it;
// - a device that came after another one was out, and whose way in goes back to that one or cannot be told yet, is held: it stays in
//   the list and has no say until it is settled (origin.ts, restoreHolds). What it says meanwhile counts as said by one that is out.
// From when a device was out is the time of the earliest signed removal of it that this PC heard of, also where a later one is
// kept: that one is kept beside it and told on with it (Heard.first), never as a bare time that nobody signed.
// Owns: kv 'company'/'heard' (per key of a kept removal), 'company'/'brought' and 'company'/'ended' (per device), which an app from
// before does not read; where a note is missing (kept by such an app), the time in the removal counts. Never: applies or signs anything.

import type { Db } from '../db/database.ts';
import type { DeviceEntry, Numbers } from '../numbers/types.ts';
import { KvRepo } from '../store/kv.ts';
import type { Removal } from '../../shared/company/index.ts';
import { accountsOf, beginNotes, tiesOf, type Loss, type Tie } from './origin.ts';
import { pairedLater } from '../numbers/pairing.ts';
import { bringsBack, liveDevice, setHolds } from './rules.ts';

const NS = 'company';
/** How far another device's clock may be off. */
export const SKEW_MS = 5 * 60_000;
/** So many devices keep a note of who brought or ended them, the latest. */
const MAX_BROUGHT = 512;
/** So many devices are looked at to say who brought those whose word a removal is. */
const MAX_ORIGINS = 16;
/** So often the holds are worked out again, each time with those the last one found: whoever is held says nothing that counts. */
const MAX_PASSES = 4;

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
  /**
   * Who signed it on every way it was heard here: these never wait for it (origin.ts). One that only some of the ways name may have
   * added its own word to it. None at all: kept by an app from before, and nobody waits for it.
   */
  whose?: string[];
}

/** A signed removal with when it was heard and whose word it was. */
export interface Dated extends Pick<Heard, 'at' | 'words'> { removal: Removal }

/**
 * Who brought a device into the list here (the keys of all who signed for it) or ended it by a line of the sync, and when.
 * `sure`: by a row they signed, or let in on this PC; not by the sync or the lists alone, where who sends it may have it from
 * the very PC that asks. `told`: for one of those, what the one in `by` said since of where it has it from, back to a signed row
 * (0: no note). `join`: it was in the list this PC got when it came into the company.
 */
export interface Brought { by: string[]; at: number; sure?: boolean; told?: Brought | 0; join?: boolean }

/** The signed removals kept here, the latest first. */
export const removalsOf = (db: Db): Removal[] => new KvRepo(db).get<Removal[]>(NS, 'removals') ?? [];

type Lates = Map<string, boolean>;

/** What the devices list has of one key: the entry that counts, as deviceByKey finds it, and when a phone was paired with it last. */
interface Seen { row: DeviceEntry; paired: number }

/** Who is held, by key, as last worked out for these numbers (restoreHolds). */
const tied = new WeakMap<Numbers, ReadonlyMap<string, Tie>>();
export const tiesHere = (numbers: Numbers | undefined): ReadonlyMap<string, Tie> => (numbers && tied.get(numbers)) ?? new Map();

/** The removals kept here with what is known about them, as they were when this list was made. */
export class HeardList {
  readonly removals: Removal[];
  private readonly db: Db;
  private readonly numbers: Numbers | undefined;
  private readonly notes: Record<string, Heard>;
  private readonly ties: ReadonlyMap<string, Tie>;
  /** Which of the kept ones are late, each worked out once; one being asked about counts as standing. */
  private readonly lates: Lates = new Map();
  private readonly gones = new Map<string, Removal | undefined>();
  private readonly kept: ReadonlyMap<string, Removal>;
  private rows: Map<string, Seen> | undefined;
  private brought: Record<string, Brought> | undefined;
  constructor(db: Db, numbers: Numbers | undefined, ties = tiesHere(numbers)) {
    this.db = db;
    this.numbers = numbers;
    this.ties = ties;
    this.removals = removalsOf(db);
    this.kept = new Map(this.removals.map((one) => [one.key, one]));
    this.notes = Object.fromEntries(Object.entries(new KvRepo(db).get<Record<string, Heard>>(NS, 'heard') ?? {}).filter(([key, note]) => note.of === this.kept.get(key)?.at));
  }

  of(key: string): Removal | undefined { return this.kept.get(key); }
  note(key: string): Heard | undefined { return this.notes[key]; }

  /** The devices list by key, read once for all that is asked here, not anew for each removal. */
  private seen(key: string): Seen | undefined {
    if (!this.rows) {
      this.rows = new Map();
      for (const row of this.numbers?.devices({ withRemoved: true }) ?? []) {
        if (!row.key) continue;
        const had = this.rows.get(row.key);
        const inUse = row.removedAt === undefined;
        const later = !had || (inUse === (had.row.removedAt === undefined) ? row.addedAt >= had.row.addedAt : inUse);
        this.rows.set(row.key, { row: later ? row : had.row, paired: Math.max(had?.paired ?? -Infinity, row.kind === 'phone' ? row.addedAt : -Infinity) });
      }
    }
    return this.rows.get(key);
  }

  /** Whether a phone taken out at `at` was paired again since (rules.ts isBack). */
  back(key: string, at: number): boolean { return bringsBack({ kind: 'phone', addedAt: this.seen(key)?.paired ?? -Infinity }, at); }

  /** From when on nothing the device of this removal said counts: from when it was out, or the one it waited for (waitsFor). */
  since(removal: Removal, lates: Lates = this.lates): number {
    const other = this.waitsFor(removal.key);
    return Math.min(this.wordSince(removal, lates), other ? this.wordSince(other, lates) : Infinity);
  }

  /** From when on the device of this removal was out. By its own word alone: from when that was heard here, whatever time it gave. */
  wordSince(removal: Removal, lates: Lates = this.lates): number {
    const note = this.notes[removal.key];
    const at = removal.at;
    const first = this.first(removal.key, lates);
    if (first) return Math.min(at, first.at);
    const root = note?.words?.find((word) => word.key !== removal.key); // it went with another one, as the one who told it says
    if (root && this.knows(root) && this.out(root.key, lates)) return Math.min(at, root.at);
    return removal.by === removal.key ? Math.max(at, note?.told?.at ?? note?.at ?? 0) : at;
  }

  /** The earlier removal kept beside the one of this key, where it stands. */
  private first(key: string, lates: Lates = this.lates): Removal | undefined {
    const first = this.notes[key]?.first;
    return first && !this.once(`${key} first`, lates, () => this.judge(first.removal, first, lates)) ? first.removal : undefined;
  }

  /** The removals others may have to wait for (origin.ts), also of a device that is back since: those that stand. By its own word alone a device takes nobody along. */
  losses(): Loss[] {
    return this.removals.flatMap((removal) => {
      const { key, by, at } = removal;
      const note = this.notes[key];
      if (!note?.whose || this.late(removal)) return [];
      const first = this.first(key);
      if (by === key && (!first || first.by === key)) return [];
      return [{ key, since: first && first.by !== key ? Math.min(at, first.at) : at, whose: new Set(note.whose), heard: note.told?.at ?? note.at }];
    });
  }

  /** Since when each device that is out here was out. */
  goneSince(): Map<string, number> {
    return new Map(this.removals.flatMap((removal) => (this.gone(removal.key) ? [[removal.key, this.since(removal)] as const] : [])));
  }

  /** The removal that has the device with this key out now, whether it stands or not: not one it came back after. */
  gone(key: string): Removal | undefined {
    if (!this.gones.has(key)) {
      const removal = this.of(key);
      const row = removal && this.seen(key)?.row;
      this.gones.set(key, removal && ((row && row.removedAt === undefined) || this.back(key, removal.at)) ? undefined : removal);
    }
    return this.gones.get(key);
  }

  /** The same, only where it stands. For a device that is held: the removal it waits for, since its word counts no more than that of the one that is out. */
  out(key: string, lates: Lates = this.lates): Removal | undefined {
    const removal = this.gone(key);
    if (removal && !this.once(key, lates, () => this.judge(removal, this.notes[key], lates))) return removal;
    return this.waitsFor(key);
  }

  /** The removal the device with this key is held for, or was when it was taken out itself. A phone paired again since is another row. */
  private waitsFor(key: string): Removal | undefined {
    const tie = this.ties.get(key);
    const row = tie && this.seen(key)?.row;
    return tie && (!row || row.removedAt !== undefined || row.ref === tie.ref) ? this.of(tie.of) : undefined;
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
    const came = this.cameWith(removal, signed, out, note?.brought, note?.told?.by);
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
  private cameWith(removal: Removal, signed: readonly Removal[], out: Removal, told: Record<string, Brought> = {}, teller?: string): Map<string, number> {
    if (!this.numbers) return new Map();
    const own = (this.brought ??= broughtOf(this.db));
    const says = Object.entries(told).filter(([key]) => (own[key] ? hadFrom(own[key], teller) : !this.seen(key)));
    const notes = { ...own, ...Object.fromEntries(says.map(([key, note]) => [key, { ...note, at: Math.min(note.at, own[key]?.at ?? note.at) }])) };
    // The source can speak separately. Those out by the other word cannot give that word a new origin either way.
    const excluded = new Set([out.key, ...broughtBy(this.db, this.numbers, out.key, out.at, undefined, own)]);
    for (const [key, note] of Object.entries(notes)) notes[key] = origin(note, removal.key, excluded);
    const gone = broughtBy(this.db, this.numbers, removal.key, removal.at, (key) => signed.some((word) => word.by === key), notes);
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

const selfKeyOf = (numbers: Numbers): string | undefined => {
  const n = numbers.self()?.device;
  return n === undefined ? undefined : numbers.device(n)?.key;
};
const sameHeld = (a: ReadonlyMap<string, Tie>, b: ReadonlyMap<string, Tie>): boolean => a.size === b.size && [...a].every(([key, tie]) => b.has(key) && b.get(key)!.ref === tie.ref);
/** All a page shows of a hold (held-view.ts) and the next pass asks of it, to tell whether it changed. */
export const tieText = (tie: Tie | undefined): string => (tie ? JSON.stringify([tie.ref, tie.of, tie.leads, tie.waits]) : '');
const sameTies = (a: ReadonlyMap<string, Tie>, b: ReadonlyMap<string, Tie>): boolean => a.size === b.size && [...a].every(([key, tie]) => tieText(b.get(key)) === tieText(tie));

/**
 * Works out from what is kept which devices are held (origin.ts), from the start each time, and holds just those. One that is held
 * has no say: a removal it signed can fall and settle others, and it vouches for nobody. So again, until nothing changes. Where
 * that has no end – two that took out the one the other came by – both wait. True: other devices than before.
 */
export function restoreHolds(db: Db, numbers: Numbers): boolean {
  if (!numbers.hold) return false; // a fake
  let ties: ReadonlyMap<string, Tie> = new Map();
  let list = new HeardList(db, numbers, ties);
  const known = list.losses().length ? { self: selfKeyOf(numbers), rows: numbers.devices({ withRemoved: true }), notes: broughtOf(db), accounts: accountsOf(db) } : undefined;
  for (let pass = 1; known && pass <= MAX_PASSES; pass++) {
    if (pass > 1) list = new HeardList(db, numbers, ties);
    const next = tiesOf(list.losses(), { ...known, gone: list.goneSince() }, ties);
    const same = sameTies(next, ties);
    ties = same || pass < MAX_PASSES ? next : new Map([...ties, ...next]);
    if (same) break;
  }
  const before = tiesHere(numbers);
  tied.set(numbers, ties);
  setHolds(numbers, ties);
  return !sameHeld(before, ties);
}

/** Whether the entry `now` tells of a device that came just now: `was`, its entry until then, is none, or – of a phone – an earlier pairing. */
export const cameNow = (now: DeviceEntry | undefined, was: DeviceEntry | undefined): boolean => now !== undefined && (!was || (now.kind === 'phone' && pairedLater(now, was)));

/** The device with key `key` came into the list here now, on the word of the devices `by`. */
export function noteBrought(db: Db, numbers: Numbers, key: string, by: readonly string[], now: number, sure = false): void {
  const row = numbers.deviceByKey(key);
  const at = Math.max(now, row && row.removedAt === undefined ? row.addedAt : 0); // later than now only where this clock runs behind (addedInTime)
  const had = broughtOf(db);
  if (!had[key] && Object.keys(had).length >= MAX_BROUGHT) beginNotes(db, now, true); // the oldest note goes: that device was here before now, nothing more is known
  new KvRepo(db).set(NS, 'brought', latest(had, key, { by: [...new Set(by)], at, ...(sure ? { sure } : {}) }), Date.now());
  restoreHolds(db, numbers);
}

/** This PC came into the company now by the device `from`, with the devices `keys` of that one's list. It notes who came how from now on; one it let in itself stays that. */
export function noteJoined(db: Db, numbers: Numbers, from: string, keys: readonly string[], now: number): void {
  const self = selfKeyOf(numbers);
  const had = broughtOf(db);
  const others = new Set(keys.filter((key) => key && key !== self && key !== from && !(self && had[key]?.by.includes(self))));
  const notes = [...[...others].map((key) => [key, { by: [from], at: now, join: true }] as const), ...Object.entries(had).filter(([key]) => !others.has(key))];
  beginNotes(db, now, true);
  new KvRepo(db).set(NS, 'brought', Object.fromEntries(notes.slice(0, MAX_BROUGHT)), Date.now());
  restoreHolds(db, numbers);
}

/** Whether a device came from the lists or the sync of the device `from`, and by nothing else. */
const hadFrom = (note: Brought, from: string | undefined): boolean => !note.sure && note.by.length === 1 && note.by[0] === from;

/** What `from` says (`listed`) of the devices this PC has from it alone: where it has them from itself. Two that took each other out are told apart by it (cameWith). */
export function noteTold(db: Db, from: string, listed: unknown, former?: unknown): void {
  const brought = broughtOf(db);
  const next = Object.fromEntries(Object.entries(brought).map(([key, note]) => {
    const told = hadFrom(note, from) ? listedAs(listed, key) ?? listedAs(former, key) : undefined;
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
function listedAs(listed: unknown, key: string): Brought | 0 | undefined {
  return listed && typeof listed === 'object' && Object.hasOwn(listed, key) ? readNote((listed as Record<string, unknown>)[key]) : undefined;
}

/** One source per list hop, several signers at the end. Bound both the depth and the amount kept from an untrusted message. */
function readNote(had: unknown, left = MAX_ORIGINS): Brought | 0 | undefined {
  if (had === 0) return 0;
  const { at, by, sure, told } = (had ?? {}) as Partial<Brought>;
  if (!Number.isSafeInteger(at) || !Array.isArray(by) || !by.length || by.length > left || by.some((one) => typeof one !== 'string' || !one || one.length > 64)) return undefined;
  const next = by.length === 1 && !sure && left > 1 ? readNote(told, left - 1) : undefined;
  return { by, at: at!, ...(sure === true ? { sure } : {}), ...(next !== undefined ? { told: next } : {}) };
}

/** For judging two competing words only: follow the list copies to the first admission, never past the device in question. */
function origin(note: Brought, stop: string, excluded: ReadonlySet<string>): Brought {
  const seen = new Set<string>();
  let at = note.at;
  while (!note.sure && note.by.length === 1 && note.told && !note.by.includes(stop)) {
    const [via] = note.by;
    if (excluded.has(via) || seen.has(via) || seen.size >= MAX_ORIGINS) break;
    seen.add(via);
    note = note.told;
    at = Math.min(at, note.at);
  }
  return { by: note.by, at };
}

/** Who brought the devices `keys`, and those who did, as one that tells of a removal lists them (state.ts listed). */
export function originsOf(listed: unknown, keys: readonly string[], now: number): Record<string, Brought> | undefined {
  const all = new Set(keys);
  const found: Array<[string, Brought]> = [];
  for (const key of all) {
    const had = listedAs(listed, key);
    if (!had) continue;
    found.push([key, { ...had, at: Math.min(had.at, now) }]);
    for (const one of had.by) if (all.size < MAX_ORIGINS) all.add(one);
  }
  return found.length ? Object.fromEntries(found) : undefined;
}

/**
 * The devices that go with the one with key `key`, out since `since`: all who brought them were it or go with it too, and
 * they came after that. Not a `spared` one and what only that one brought. Those that are out already are among them: what
 * they brought goes too, whichever removal comes first.
 */
export function broughtBy(db: Db, numbers: Numbers, key: string, since: number, spared: (key: string) => boolean = () => false, brought = broughtOf(db)): string[] {
  const notes = Object.entries(brought).filter(([one, note]) => note.at > since && !spared(one));
  const out = new Set([key]);
  for (let before = 0; before !== out.size;) {
    before = out.size;
    for (const [one, note] of notes) if (note.by.every((by) => out.has(by)) && !out.has(one)) out.add(one);
  }
  out.delete(key);
  return [...out];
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
