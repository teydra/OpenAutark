// What a device takes from another one, what it says to one that is out, and what the person is asked before a removal
// (My ID, 23.12.2026). The rule itself is list.ts.
// - Entries are taken only from a device that is in by the taker's own list, and only while the taker is in itself. A device
//   that took them from anybody would let everyone who was kicked out throw out the rest.
// - A device that is out hears one thing: the removal that put it out, with the way from the first device to its signer, so
//   it can check that this was one of its own. Who says so must be in by its own list, or let in by one that is, as that way
//   shows: a phone that came while this device was off may say it, a device this one removed and all that came by it may not.
// - So a thief who is faster stays listed on the devices he reached first, until Remove is pressed there as well. There is no
//   rule against it on purpose (design 1.5).
// Owns: these decisions. Never: who is on the other end (the connection proves the key), signing, storage.

import { entryIn, entryOk, idOf, MAX_ADDS, MAX_DEVICES, signaturesOk, type Add, type Entry, type Open, type Remove } from './entries.ts';
import type { Verify } from './keys.ts';
import { begun, chainOf, effectOf, joined, letIn, MAX_REMOVALS_ALL, mayRemove, roomIn, standingOf, type Entries } from './list.ts';
import { MAX_LINKS } from './proof.ts';

/** The longest list a device can hold: one `open`, a `leave` for every device. More is refused before anything is checked. */
export const MAX_ENTRIES = 1 + MAX_ADDS + MAX_REMOVALS_ALL + MAX_DEVICES;

/** Whether `one` and `other` are both in, by a list that is not finished: the only ones who may exchange anything. */
function together(held: Entries, one: string, other: string): boolean {
  const { in: now, finished } = standingOf(held);
  return !finished && one !== other && now.has(one) && now.has(other);
}

/** The entries of `given` that hold, those already in `known` without checking them again. `newer`: it has a kind this version does not know. */
function read(given: readonly unknown[], verify: Verify, known: ReadonlySet<string> = new Set()): { entries: Entry[]; refused: number; newer: boolean } {
  const entries: Entry[] = [];
  let refused = 0;
  let newer = false;
  for (const value of given) {
    const entry = entryIn(value);
    if (entry && known.has(idOf(entry))) continue;
    if (entry && signaturesOk(entry, verify)) { entries.push(entry); continue; }
    refused++;
    const kind = (value as { t?: unknown } | null)?.t;
    if (typeof kind === 'string' && !['open', 'add', 'remove', 'leave'].includes(kind)) newer = true;
  }
  return { entries, refused, newer };
}

/** `entries` is the list from now on (the same array: nothing new). */
export interface Taken { entries: Entries; refused: number; newer: boolean }

/** What device `me` makes of the list `given` by device `from`; undefined: it takes nothing from that one. */
export function take(held: Entries, { me, from }: { me: string; from: string }, given: unknown, verify: Verify): Taken | undefined {
  if (!Array.isArray(given) || given.length > MAX_ENTRIES || !together(held, me, from)) return undefined;
  const { entries, refused, newer } = read(given, verify, new Set(held.map(idOf)));
  return { entries: joined(held, entries), refused, newer };
}

/**
 * The first list of device `me`, given by `by`, the device that let it in: of the person `root`, whole, not finished, and both
 * of them in. Else undefined, and the device joins nobody.
 */
export function firstList(given: unknown, { root, me, by }: { root: string; me: string; by: string }, verify: Verify): Entries | undefined {
  if (!Array.isArray(given) || given.length > MAX_ENTRIES) return undefined;
  const { entries } = read(given, verify);
  const opens = entries.filter((entry): entry is Open => entry.t === 'open' && entry.root === root);
  if (opens.length !== 1) return undefined;
  const list = joined(begun(opens[0]), entries);
  return together(list, me, by) && letIn(list).get(by)?.some((add) => add.key === me) ? list : undefined;
}

/**
 * The list of device `me` once `firstList` has read what `by` gave it. `held`: what this device still has of the same person from
 * before; it belongs to its list again. `told`: what other devices answered when it asked for removals, each a list of entries.
 * Those only decide whether it joins and are not kept: anybody may answer, so a device that was kicked out can spoil a join
 * this way, no more. 'removed': one of the two is out by any of it.
 */
export function joinList(list: Entries, { me, by }: { me: string; by: string }, { held, told = [] }: { held?: Entries; told?: readonly unknown[] }, verify: Verify): Entries | 'removed' | 'finished' {
  const all = held ? joined(held, list) : list;
  if (standingOf(all).finished) return 'finished';
  if (!together(all, me, by)) return 'removed';
  const known = new Set(all.map(idOf));
  const spoils = (answer: unknown) => Array.isArray(answer) && answer.length <= MAX_ENTRIES && !together(joined(all, read(answer, verify, known).entries), me, by);
  return told.some(spoils) ? 'removed' : all;
}

/**
 * Why a device that still holds `held` of a person cannot join through `by`, as far as it knows by itself; undefined: nothing
 * speaks against it. Asked before the new key gives its word, or `by` would let in a key that nobody will ever use.
 */
export function cannotJoin(held: Entries, by: string): 'removed' | 'finished' | undefined {
  const { ever, in: now, finished } = standingOf(held);
  return finished ? 'finished' : ever.has(by) && !now.has(by) ? 'removed' : undefined;
}

// ------------------------------------------------------------------ a device that is out

/** `chain`: `open`, then every `add` down to the signer of `removal`. */
export interface Notice { chain: [Open, ...Add[]]; removal: Remove }

/** What the device `key` is told when it is out; undefined: it is not, it went itself, or nobody here ever knew it. */
export function noticeFor(held: Entries, key: string): Notice | undefined {
  const { ever, in: now } = standingOf(held);
  if (!ever.has(key)) return undefined; // and no removal reaches one that is in
  const lets = letIn(held);
  const all = held.filter((entry): entry is Remove => entry.t === 'remove' && effectOf(entry, lets).has(key));
  // The one that explains most: by a device that is still there, and one that names this key.
  const removal = all.find((entry) => now.has(entry.by) && entry.out.includes(key)) ?? all.find((entry) => now.has(entry.by)) ?? all[0];
  const chain = removal && chainOf(held, removal.by);
  return chain && { chain, removal };
}

/**
 * What device `me` gives the device `to` when they meet: its whole list when both are in, the notice when `to` is out, and
 * when it left itself, that word and nothing else: nobody would ever hear of it otherwise. Undefined: nothing, because `me`
 * was put out, its list is finished, or it does not know `to`.
 */
export function give(held: Entries, { me, to }: { me: string; to: string }): { list: Entries } | { notice: Notice } | undefined {
  const { in: now, finished } = standingOf(held);
  if (finished || me === to) return undefined;
  if (!now.has(me)) {
    const left = now.has(to) ? held.filter((entry) => entry.t === 'leave' && entry.by === me) : [];
    return left.length ? { list: left } : undefined;
  }
  if (now.has(to)) return { list: held };
  const notice = noticeFor(held, to);
  return notice && { notice };
}

/** The list of device `me` after `from` told it that it is out; undefined: that does not hold, and nothing changes. */
export function hear(held: Entries, { me, from }: { me: string; from: string }, notice: unknown, verify: Verify): Entries | undefined {
  const { chain, removal: said } = (notice ?? {}) as { chain?: unknown; removal?: unknown };
  if (!Array.isArray(chain) || chain.length > MAX_DEVICES) return undefined;
  const removal = entryOk(said, verify);
  if (removal?.t !== 'remove') return undefined;
  const { entries, refused } = read(chain, verify, new Set(held.map(idOf)));
  if (refused || entries.some((entry) => entry.t !== 'add')) return undefined; // another `open` is another person
  const wider = joined(held, entries);
  if (!together(wider, me, from)) return undefined;
  const next = joined(wider, [removal]);
  return next !== wider && effectOf(removal, letIn(next)).has(me) ? next : undefined;
}

// ------------------------------------------------------------------ what the person presses

/** Why device `me` cannot let `key` in. `known`: a key comes in once and never again, so the device makes a new one. */
export type NoRoom = 'out' | 'known' | 'full' | 'deep';

/**
 * Whether `me` may sign an `add` for `key`; undefined: yes. `full`: it would finish this My ID. `deep`: the chain would be
 * longer than the meeting server takes, so another device has to let it in.
 */
export function cannotLetIn(held: Entries, me: string, key: string): NoRoom | undefined {
  const { root, ever, in: now, finished } = standingOf(held);
  if (finished || !now.has(me)) return 'out';
  if (key === root || ever.has(key)) return 'known';
  if (roomIn(held) < 1) return 'full';
  return chainOf(held, me)!.length >= MAX_LINKS ? 'deep' : undefined;
}

/** A device that a removal would take along, and which device let it in. */
export interface Falls { key: string; by: string }

/** For the question before device `me` removes `target`: what that one had let in, and what those let in, as far as it is in. */
export function fallsWith(held: Entries, me: string, target: string): Falls[] {
  const { in: now } = standingOf(held);
  const lets = letIn(held);
  const gone = effectOf({ by: me, out: [target], stay: [] }, lets);
  const by = new Map([...gone].flatMap((key) => (lets.get(key) ?? []).map((add): [string, string] => [add.key, key])).reverse()); // reversed: the nearest one wins
  return [...gone].filter((key) => key !== target && now.has(key)).map((key) => ({ key, by: by.get(key)! }));
}

/**
 * What `me` signs to remove `target` while the devices in `mine` stay: whoever was asked about and not ticked is out. Undefined:
 * `me` may not, one of the keys is none of this list, or there is nothing left to remove. 'full': this removal would finish
 * this My ID, so no other device would ever hear of it. Another device may still sign it, or the person begins a new My ID.
 */
export function removalOf(held: Entries, me: string, target: string, mine: readonly string[]): Pick<Remove, 'out' | 'stay'> | 'full' | undefined {
  const { ever, in: now, finished } = standingOf(held);
  if (finished || !now.has(me) || target === me || !ever.has(target)) return undefined;
  if (mine.some((key) => !ever.has(key) || key === me || key === target)) return undefined;
  const falls = fallsWith(held, me, target);
  if (!falls.length && !now.has(target) && held.some((entry) => entry.t === 'remove' && entry.out.includes(target))) return undefined;
  if (!mayRemove(held, me)) return 'full';
  const stay = [...new Set(mine)].sort();
  return { out: [target, ...falls.map(({ key }) => key).filter((key) => !stay.includes(key))].sort(), stay };
}
