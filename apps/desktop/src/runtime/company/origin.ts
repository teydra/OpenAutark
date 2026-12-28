// Which devices of the list here wait after a removal (25.12.2026). A device that came here after another one was taken out, and
// whose way in goes back to that one or cannot be told yet, is held: out of this PC's list at once – no link, no sync, no say – and
// not removed. Its row, its key and its tokens stay, nothing about it goes out as an ending, and once it is settled it is back by itself.
// Settled, counted outward from this PC: what this PC let in itself; then each device of which one that was here before the
// removal says on its own link that it let that device in, or had it before; then those a settled one says that of. What one
// device says for another is no such word.
// It is worked out anew from what is kept (heard.ts restoreHolds), never written down as a verdict: a word that comes weeks later
// settles, and one that turns out to be of a device that was out settles nothing any more.
// Owns: kv 'company'/'accounts' (what each linked device says of those it lists, and which removals it knows), 'company'/'noted'
// (since when this PC notes who came how), and the working out. Never: ends, links or shows a device.

import { uptime } from 'node:os';
import type { Db } from '../db/database.ts';
import type { DeviceEntry } from '../numbers/types.ts';
import { KvRepo } from '../store/kv.ts';
import type { Brought } from './brought.ts';

const NS = 'company';
/** So long after a removal was heard here a device whose way cannot be told is held when it comes. One that comes later is let in. */
export const OPEN_MS = 14 * 24 * 60 * 60_000;
/** So many devices are looked at to say who brought those whose word a removal is. */
export const MAX_ORIGINS = 16;
const MAX_TELLERS = 64;
const MAX_SAYS = 512;
const MAX_KNOWS = 256;
const MAX_SIGNERS = 16;
/** So far two readings of when a machine started may differ and still count as the same: no clock was set by more in between. */
const STEADY_MS = 60_000;

/** `here`: a time a teller wrote, by the clock here, where its own is behind. `run`: set in the run its account is in, which can still show that it is less behind. */
export interface Shift { here?: number; run?: true }

/**
 * A stretch in which neither machine restarted and no clock was set by much, as far as both tell: when the teller's machine started
 * by its clock (`sent`) and when this one did by the clock here (`own`), both as the first message of it said.
 */
export interface Run { sent: number; own: number }

/** What a device says of one it lists or listed: who brought that one there, and when. Without `by` it has no note of it. `heard`: since when it says so. */
export interface Said extends Shift { heard: number; by?: string[]; at?: number }

/** What a linked device told of its list. `noted`: since when it keeps notes; an app from before does not say. `knows`: the removed keys it told of, and when it first did. */
export interface Account extends Shift { noted?: number; clock?: Run; says: Record<string, Said>; knows: Record<string, number> }

/** The parts of 'company.state' (state.ts) an account is made of, as they came. */
export interface Telling { listed?: unknown; former?: unknown; noted?: unknown; removed?: unknown; earlier?: unknown; now?: unknown; started?: unknown }

/** A kept removal that stands: of whom, from when on, whose word it is, and since when it is known here. */
export interface Loss { key: string; since: number; whose: ReadonlySet<string>; heard: number }

/** What is known here of who came how. `rows`: the list with those out and held; `gone`: since when each device that is out was out. */
export interface Known { self: string | undefined; rows: readonly DeviceEntry[]; notes: Record<string, Brought>; accounts: Record<string, Account>; gone: ReadonlyMap<string, number> }

/**
 * Why a device is held: for the removal of the device `of`. `leads`: its way goes back there; else nobody could tell it yet. `waits`:
 * the PCs that have not spoken since they heard of that removal. `until`: when that no longer holds a newcomer whose way is not known.
 */
export interface Tie { of: string; ref?: string; leads: boolean; waits: string[]; until: number }

const own = <T>(record: Record<string, T> | undefined, key: string): T | undefined => (record && Object.hasOwn(record, key) ? record[key] : undefined);
const entriesOf = (value: unknown): Array<[string, unknown]> => (value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value).slice(0, MAX_SAYS) : []);
const isKey = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.length <= 64;
const isTime = (value: unknown): value is number => Number.isSafeInteger(value);

export const accountsOf = (db: Db): Record<string, Account> => new KvRepo(db).get<Record<string, Account>>(NS, 'accounts') ?? {};

/** Since when this PC notes who came how: a device it has no note of was here before that. */
export const notedOf = (db: Db): number | undefined => new KvRepo(db).get<number>(NS, 'noted');

/** This PC notes who came how from `at` on. `anew`: also where it did before – its list is a new one, or a note went. */
export function beginNotes(db: Db, at: number, anew = false): void {
  if (anew || notedOf(db) === undefined) new KvRepo(db).set(NS, 'noted', at, Date.now());
}

function saidOf(value: unknown, now: number): Said | undefined {
  if (value === 0) return { heard: now };
  const { by, at } = (value ?? {}) as Partial<Brought>;
  return isTime(at) && Array.isArray(by) && by.length > 0 && by.length <= MAX_SIGNERS && by.every(isKey) ? { heard: now, by: [...by], at } : undefined;
}

/** The run a message belongs to: that of the ones before (`had` itself) while both sides say the same of when their machines started. An app from before says nothing. */
function runOf({ now, started }: Telling, own: number | undefined, had: Run | undefined): Run | undefined {
  if (!isTime(now) || !isTime(started) || own === undefined) return undefined;
  return had && Math.abs(had.sent - started) <= STEADY_MS && Math.abs(had.own - own) <= STEADY_MS ? had : { sent: started, own };
}

/**
 * Keeps what the linked device `from` tells now. The same word keeps the time it was first heard; one it says nothing of any more, or
 * has no note of any more, keeps the last one. `behind`: by how much a clock that shows `told` is behind one that shows `here`
 * (state.ts). A time it wrote down by a clock that is behind seems too early here, as if that device had come before the removal.
 * One later than its clock is now it wrote down by another clock. Where its clock is ahead nothing is moved: that could only let
 * devices in. `started`: when this machine started, by the clock here. True: it tells something new.
 */
export function noteAccount(db: Db, from: string, told: Telling, now: number, behind: (told: unknown, here: number) => number, started?: number): boolean {
  const all = accountsOf(db);
  const had = own(all, from);
  const clock = runOf(told, started, had?.clock);
  const goesOn = clock !== undefined && clock === had?.clock;
  const off = behind(told.now, now); // what this message shows
  // Over the run, measured from its first clocks: a clock set a little does not move it. Sleep counts on both sides.
  // `leeway`: how much further behind than that the teller's clock is taken to be.
  const shows = goesOn ? (leeway: number): number => behind(clock.sent + ((told.now as number) - (told.started as number)) - leeway, clock.own + (now - started!)) : undefined;
  const over = shows ? shows(0) : off;
  // A word heard now: the most either shows. One heard before never gets more than it has, and less where the run shows less.
  const here = (at: number | undefined): Shift => {
    const by = Math.max(0, off, over);
    return at !== undefined && by > 0 && at + off <= now ? { here: at + by, ...(clock ? { run: true as const } : {}) } : {};
  };
  // A shift made earlier: while its run goes on, what that run shows by now counts; after it, it stays as it was made. Inside a
  // run either clock may have been set by STEADY_MS, so none of a shift is taken back that this could make up.
  const kept = ({ here: was, run }: Shift, at: number | undefined): Shift => {
    if (was === undefined) return {};
    if (!run || !shows || at === undefined) return { here: was };
    const left = shows(2 * STEADY_MS);
    return left > 0 ? { here: Math.min(was, at + left), run: true } : {};
  };
  const says = new Map(Object.entries(had?.says ?? {}).map(([key, { here: was, run, ...said }]) => [key, { ...said, ...kept({ here: was, run }, said.at) } as Said]));
  for (const [key, value] of [...entriesOf(told.former), ...entriesOf(told.listed)]) {
    const said = isKey(key) ? saidOf(value, now) : undefined;
    const before = says.get(key);
    if (!said || (before && (!said.by || (before.at === said.at && before.by?.join() === said.by.join())))) continue;
    says.set(key, { ...said, ...here(said.at) });
  }
  const knows = new Map(Object.entries(had?.knows ?? {}));
  for (const one of [told.earlier, told.removed].flatMap((list) => (Array.isArray(list) ? list.slice(0, MAX_KNOWS) : []))) {
    const key = (one as { key?: unknown } | null)?.key;
    if (isKey(key) && !knows.has(key)) knows.set(key, now);
  }
  const next: Account = {
    ...(isTime(told.noted) ? { noted: told.noted, ...(told.noted !== had?.noted ? here(told.noted) : kept(had, had.noted)) } : {}),
    ...(clock ? { clock } : {}),
    says: Object.fromEntries([...says].sort(([, a], [, b]) => b.heard - a.heard).slice(0, MAX_SAYS)),
    knows: Object.fromEntries([...knows].sort(([, a], [, b]) => b - a).slice(0, MAX_KNOWS)),
  };
  if (JSON.stringify(next) === JSON.stringify(had)) return false;
  const others = Object.entries(all).filter(([key]) => key !== from).slice(0, MAX_TELLERS - 1);
  new KvRepo(db).set(NS, 'accounts', Object.fromEntries([[from, next], ...others]), now);
  return true;
}

/**
 * Who is held, for all removals together, and who would be if it were not out itself (without `ref`). `before`: who was by the
 * last pass – a device that is held says nothing that counts.
 */
export function tiesOf(losses: readonly Loss[], known: Known, before: ReadonlyMap<string, Tie>): Map<string, Tie> {
  const here = new Map(known.rows.flatMap((row) => (row.key && row.removedAt === undefined ? [[row.key, row] as const] : [])));
  const ties = new Map<string, Tie>();
  for (const loss of losses) {
    for (const [key, tie] of tiedBy(loss, known, here, before)) if (!ties.has(key) || (tie.leads && !ties.get(key)!.leads)) ties.set(key, tie);
  }
  return ties;
}

function tiedBy(loss: Loss, known: Known, here: ReadonlyMap<string, DeviceEntry>, before: ReadonlyMap<string, Tie>): Array<[string, Tie]> {
  const { key, since } = loss;
  const { self, accounts, gone } = known;
  // Those whose word the removal is stay: a new PC takes the old one out that let it in, and a PC that was off hears of both at once.
  const came = new Map(Object.entries(known.notes).filter(([one, note]) => note.at > since && one !== key && one !== self && !loss.whose.has(one)));
  const listed = (one: string): boolean => here.has(one) || gone.has(one); // one that is out by now too: what it said while it was held does not count later
  if (![...came.keys()].some(listed)) return [];

  // Whose word counts, and by when it has to have been heard: of one that is out only what it said until then, also of this one
  // while its row still stands.
  const tellers = new Map<string, number>();
  const speaks = (one: string): void => {
    const by = gone.get(one) ?? (one === key ? since : here.get(one)?.kind === 'pc' && !before.has(one) ? Infinity : undefined);
    if (by !== undefined) tellers.set(one, by);
  };
  for (const one of new Set([...here.keys(), ...gone.keys()])) if (one !== self && !came.has(one)) speaks(one);
  const first = [...tellers].flatMap(([one, by]) => (by === Infinity ? [one] : []));

  const vouches = (teller: string, by: number, one: string): boolean => {
    const account = own(accounts, teller);
    const said = own(account?.says, one);
    if (!said || said.heard > by) return false;
    if (said.by) return said.by.includes(teller) || (said.here ?? said.at!) <= since;
    return account!.noted !== undefined && (account!.here ?? account!.noted) <= since;
  };
  const settled = new Set<string>();
  for (let size = -1; size !== settled.size;) {
    size = settled.size;
    for (const [one, note] of came) {
      if (settled.has(one) || !((self !== undefined && note.by.includes(self)) || [...tellers].some(([teller, by]) => vouches(teller, by, one)))) continue;
      settled.add(one);
      speaks(one);
    }
  }

  // The way of the others, from one that has it to the one it has it from: one that goes back there is enough.
  const leads = new Set<string>();
  const goesBack = (one: string, by: readonly string[], seen: Set<string>): boolean => by.some((via) => {
    if (via === key || leads.has(via)) return true;
    if (seen.has(via)) return false;
    seen.add(via);
    return goesBack(one, own(own(accounts, via)?.says, one)?.by ?? [], seen);
  });
  for (let size = -1; size !== leads.size;) {
    size = leads.size;
    for (const [one, note] of came) if (!settled.has(one) && !leads.has(one) && goesBack(one, note.by, new Set())) leads.add(one);
  }

  const until = loss.heard + OPEN_MS;
  const knows = (one: string): number | undefined => own(own(accounts, one)?.knows, key);
  const open = Math.min(until, Math.max(...first.map((one) => knows(one) ?? Infinity)));
  const waits = first.filter((one) => knows(one) === undefined);
  return [...came].flatMap(([one, note]) => {
    if (!listed(one) || settled.has(one) || !(leads.has(one) || (!note.join && note.at < open))) return [];
    const ref = here.get(one)?.ref;
    return [[one, { of: key, ...(ref ? { ref } : {}), leads: leads.has(one), waits, until }]];
  });
}

/** How one that tells of a removal lists the device `key` (state.ts listed); undefined: not, or not in a way that can be read. */
export function listedAs(listed: unknown, key: string): Brought | 0 | undefined {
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

/** What the clock here shows, and what it showed when this machine started: the second moves only when the clock is set or it restarts. */
export function clocksOf(now: number, since?: () => number): { now: number; started?: number } {
  const up = since ? since() : hostUptime();
  return up === undefined ? { now } : { now, started: Math.round(now - up) };
}

/** os.uptime() counts sleep; performance.now() stops in it on Linux. Nothing where the system does not tell it: then no message is taken as late. */
function hostUptime(): number | undefined {
  try { return uptime() * 1000; } catch { return undefined; }
}
