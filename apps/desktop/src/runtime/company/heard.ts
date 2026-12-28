// What this PC heard about removals and new devices, and when, by its own clock (24.12.2026). The time in a removal or a row is
// the word of whoever signed it; whether something came before a device was out goes by the time it was heard here:
// - a removal does not stand when one of those whose word it is was out by the time it was heard ('late'). It is not told on,
//   by none of the ways a removal goes (state.ts said, index.ts relay, devices/sync/lists.ts and serve.ts). Who hears a removal
//   signed again hears all who signed it on the way, and when the teller heard it (state.ts RemovalWord). Whoever signs a word
//   answers for it: what it says about whose word it was comes beside its own signature, never in its place;
// - the end of a device that came as a plain line of the sync, signed by nobody (a goodbye to one PC goes on that way), follows
//   the same rule by who sent it: it is not told on once that one turns out to have been out (toldLate);
// - of two that took each other out, the word that came first stands, also where one of them has a device it brought in say it. The
//   other one ends nothing here (contradicted): it is noted (contests.ts), the device it names is on hold where it would have counted,
//   and a person says which of them is still theirs. This PC's own word stands against every one that came after its date;
// - a device that came after another one was out, and whose way in goes back to that one or cannot be told yet, is held: it stays in
//   the list and has no say until it is settled (origin.ts, restoreHolds). What it says meanwhile counts as said by one that is out.
// From when a device was out is the time of the earliest signed removal of it that this PC heard of, also where a later one is
// kept: that one is kept beside it and told on with it (Heard.first), never as a bare time that nobody signed.
// Owns: kv 'company'/'heard' (per key of a kept removal) and 'company'/'ended' (per device; 'company'/'brought' is brought.ts'), which an app from
// before does not read; where a note is missing (kept by such an app), the time in the removal counts. Never: applies or signs anything.

import type { Db } from '../db/database.ts';
import type { DeviceEntry, Numbers } from '../numbers/types.ts';
import { KvRepo } from '../store/kv.ts';
import type { Removal } from '../../shared/company/index.ts';
import { againstOf, firstSigner } from './contests.ts';
import { broughtBy, broughtOf, hadFrom, latest, MAX_BROUGHT, origin, sources, type Brought } from './brought.ts';
import { accountsOf, beginNotes, tiesOf, type Loss, type Tie } from './origin.ts';
import { bringsBack, listedDevice, liveDevice, setHolds } from './rules.ts';

export { broughtBy, broughtOf, cameNow, noteBefore, noteTold, type Brought } from './brought.ts';

const NS = 'company';
/** How far another device's clock may be off. */
export const SKEW_MS = 5 * 60_000;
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

/** The signed removals kept here, the latest first. */
export const removalsOf = (db: Db): Removal[] => new KvRepo(db).get<Removal[]>(NS, 'removals') ?? [];

type Lates = Map<string, boolean>;

/** What the devices list has of one key: the entry that counts, as deviceByKey finds it, and when a phone was paired with it last. */
interface Seen { row: DeviceEntry; paired: number }

/** Who is held, by key, as last worked out for these numbers (restoreHolds). */
const tied = new WeakMap<Numbers, ReadonlyMap<string, Tie>>();
export const tiesHere = (numbers: Numbers | undefined): ReadonlyMap<string, Tie> => (numbers && tied.get(numbers)) ?? new Map();

/**
 * A device on hold because two words speak against each other: `by` took it out, and `other` took `by` out, or the one `by` goes with (`out`; `outs`: all such).
 * `along`: nobody took it out, but it came in with that one and signed the other word for it, so it waits as long as that one does, and nobody is asked about it.
 */
export interface Contest { ref?: string; by: string; other: string; out: string; outs: readonly string[]; along?: string }

/** Who waits here for a person to say whose word is true, by key (contests.ts), as last worked out. Such a device has no say from then on; what it said before stays. */
const contested = new WeakMap<Numbers, ReadonlyMap<string, Contest>>();
export const contestsHere = (numbers: Numbers | undefined): ReadonlyMap<string, Contest> => (numbers && contested.get(numbers)) ?? new Map();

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
  private self: string | undefined;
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
      if (key === removal.key) return false;
      const late = (out: Removal): boolean => at > this.since(out, lates) && (this.mine(out) || at > this.heardAgainst(out, removal, words));
      const out = this.out(key, lates);
      if (out && late(out)) return true;
      // A signed word may travel without a row for its signer. Use the same origin as for competing
      // words. For a row here the local decision (including Keep) wins.
      const told = heard?.brought;
      if (!told || !Object.hasOwn(told, key) || this.seen(key)) return false;
      for (const via of sources(told)) {
        if (via === removal.key || via === key) continue;
        const loss = this.out(via, lates);
        const whose = loss && this.notes[loss.key]?.whose;
        if (!loss || loss.by === loss.key || !whose || !late(loss)) continue;
        const from = { key: loss.key, at: this.since(loss, lates) };
        if (this.cameWith(from, whose, removal, told, heard?.told?.by).has(key)) return true;
      }
      return false;
    };
    return words.some((word) => after(word.by, this.when(word, removal, heard))) || (heard?.told !== undefined && after(heard.told.by, heard.told.at));
  }

  /** Whether a kept removal is this PC's own word, and nobody else had a part in it: nothing said against it stands before it. */
  mine(removal: Removal): boolean {
    this.self ??= (this.numbers && selfKeyOf(this.numbers)) ?? '';
    return this.self !== '' && (this.notes[removal.key]?.words ?? [removal]).every((word) => word.by === this.self);
  }

  /**
   * The kept removals that have a signer of `removal` out and are themselves the word of the device it is about, or of one that
   * goes with that one: the two speak against each other, and neither the dates nor who was heard first tell which is true.
   */
  contradicted(removal: Removal, heard: Omit<Heard, 'of'>): Removal[] {
    const words = heard.words ?? [removal];
    const lates: Lates = new Map([[removal.key, false]]);
    const found = new Map<string, Removal>();
    for (const { by } of words) {
      const out = by === removal.key ? undefined : this.out(by, lates);
      if (out && this.heardAgainst(out, removal, words) > 0) found.set(out.key, out);
    }
    return [...found.values()];
  }

  /** Who signed the kept removal `out` for the device of `removal`, which speaks against it: those that came in with that one. */
  speaksFor(out: Removal, removal: Removal, heard: Omit<Heard, 'of'>): string[] {
    const note = this.notes[out.key];
    const came = this.cameWith(removal, (heard.words ?? [removal]).map((word) => word.by), out, note?.brought, note?.told?.by);
    return (note?.words ?? [out]).flatMap(({ by }) => (by !== removal.key && came.has(by) ? [by] : []));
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
    const came = this.cameWith(removal, signed.map((word) => word.by), out, note?.brought, note?.told?.by);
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
  private cameWith(removal: Pick<Removal, 'key' | 'at'>, signed: readonly string[], out: Removal, told: Record<string, Brought> = {}, teller?: string): Map<string, number> {
    if (!this.numbers) return new Map();
    const own = (this.brought ??= broughtOf(this.db));
    const says = Object.entries(told).filter(([key]) => (own[key] ? hadFrom(own[key], teller) : !this.seen(key)));
    const notes = { ...own, ...Object.fromEntries(says.map(([key, note]) => [key, { ...note, at: Math.min(note.at, own[key]?.at ?? note.at) }])) };
    // The source can speak separately. Those out by the other word cannot give that word a new origin either way.
    const excluded = new Set([out.key, ...broughtBy(this.db, this.numbers, out.key, out.at, undefined, own)]);
    for (const [key, note] of Object.entries(notes)) notes[key] = origin(note, removal.key, excluded);
    const gone = broughtBy(this.db, this.numbers, removal.key, removal.at, (key) => signed.includes(key), notes);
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

/** Whether the device with row id `ref` is out here, or on hold: the end of another one in a line of its making is not taken; signed it still is. */
export function madeByOut(db: Db, numbers: Numbers, ref: string): boolean {
  const key = numbers.deviceByRef(ref)?.key;
  return key !== undefined && (contestsHere(numbers).has(key) || new HeardList(db, numbers).out(key) !== undefined);
}

const selfKeyOf = (numbers: Numbers): string | undefined => {
  const n = numbers.self()?.device;
  return n === undefined ? undefined : numbers.device(n)?.key;
};
const sameHeld = (a: ReadonlyMap<string, { ref?: string }>, b: ReadonlyMap<string, { ref?: string }>): boolean => a.size === b.size && [...a].every(([key, tie]) => b.has(key) && b.get(key)!.ref === tie.ref);
/** All a page shows of a hold (held-view.ts) and the next pass asks of it, to tell whether it changed. */
export const tieText = (tie: Tie | undefined): string => (tie ? JSON.stringify([tie.ref, tie.of, tie.leads, tie.waits]) : '');
const sameTies = (a: ReadonlyMap<string, Tie>, b: ReadonlyMap<string, Tie>): boolean => a.size === b.size && [...a].every(([key, tie]) => tieText(b.get(key)) === tieText(tie));

/**
 * Works out from what is kept which devices are held (origin.ts), from the start each time, and holds just those. One that is held
 * has no say: a removal it signed can fall and settle others, and it vouches for nobody. So again, until nothing changes. Where
 * that has no end – two that took out the one the other came by – both wait. Those a word against a kept one names wait too, but
 * change nothing of this (contestsOf). True: other devices than before.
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
  const before = new Map<string, Contest | Tie>([...contestsHere(numbers), ...tiesHere(numbers)]);
  tied.set(numbers, ties);
  const contests = contestsOf(db, numbers, ties);
  contested.set(numbers, contests);
  const held = new Map<string, Contest | Tie>([...contests, ...ties]);
  setHolds(numbers, held);
  return !sameHeld(before, held);
}

/**
 * Who waits for a word that would have counted, were it not for one that speaks against it (contests.ts), as long as both are there.
 * One that came in with such a device and signed that other word for it waits too: else it would go on taking devices out meanwhile.
 */
function contestsOf(db: Db, numbers: Numbers, ties: ReadonlyMap<string, Tie>): Map<string, Contest> {
  const contests = new Map<string, Contest>();
  const along = new Map<string, Contest>();
  const noted = againstOf(db).filter((one) => one.hold && !ties.has(one.removal.key));
  const list = noted.length ? new HeardList(db, numbers, ties) : undefined;
  for (const { removal, heard } of noted) {
    const { key } = removal;
    const row = listedDevice(numbers, key);
    const outs = row ? list!.contradicted(removal, heard) : [];
    const [out] = outs;
    if (!out) continue;
    const contest = { ref: row!.ref, by: firstSigner(numbers, removal, heard.words), other: firstSigner(numbers, out, list!.note(out.key)?.words), out: out.key, outs: outs.map((one) => one.key) };
    contests.set(key, contest);
    for (const by of outs.flatMap((one) => list!.speaksFor(one, removal, heard))) along.set(by, { ...contest, outs: [], along: key });
  }
  for (const [key, one] of along) {
    const row = key === selfKeyOf(numbers) || ties.has(key) || contests.has(key) ? undefined : listedDevice(numbers, key);
    if (row) contests.set(key, { ...one, ref: row.ref });
  }
  return contests;
}

export const inQuestion = (numbers: Numbers | undefined): ReadonlySet<string> => new Set([...contestsHere(numbers).values()].flatMap(({ outs }) => outs)); // whose removal is in question here while the word against it has a device wait: told on by no way

/** The device with key `key` came into the list here now, on the word of the devices `by`. */
export function noteBrought(db: Db, numbers: Numbers, key: string, by: readonly string[], now: number, sure = false): void {
  const row = numbers.deviceByKey(key);
  const at = Math.max(now, row && row.removedAt === undefined ? row.addedAt : 0); // later than now only where this clock runs behind (addedInTime)
  const had = broughtOf(db);
  if (!had[key] && Object.keys(had).length >= MAX_BROUGHT) beginNotes(db, now, true); // the oldest note goes: that device was here before now, nothing more is known
  new KvRepo(db).set(NS, 'brought', latest(had, key, { by: [...new Set(by)], at, ...(sure ? { sure } : {}) }), Date.now());
  restoreHolds(db, numbers);
}

/** The notes of noteJoined alone, for the transaction of the join: whoever writes them works out the holds after its commit (restoreHolds). */
export function writeJoined(db: Db, numbers: Numbers, from: string, keys: readonly string[], now: number): void {
  const self = selfKeyOf(numbers);
  const had = broughtOf(db);
  const others = new Set(keys.filter((key) => key && key !== self && key !== from && !(self && had[key]?.by.includes(self))));
  const notes = [...[...others].map((key) => [key, { by: [from], at: now, join: true }] as const), ...Object.entries(had).filter(([key]) => !others.has(key))];
  beginNotes(db, now, true);
  new KvRepo(db).set(NS, 'brought', Object.fromEntries(notes.slice(0, MAX_BROUGHT)), Date.now());
}

/** This PC came into the company now by the device `from`, with the devices `keys` of that one's list. It notes who came how from now on; one it let in itself stays that. */
export function noteJoined(db: Db, numbers: Numbers, from: string, keys: readonly string[], now: number): void {
  writeJoined(db, numbers, from, keys, now);
  restoreHolds(db, numbers);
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
