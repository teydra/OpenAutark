// Whom this device keeps in touch with (My ID, 24.12.2026): the devices that are in; those that are out and have not heard it;
// and, for a device that left by itself, the ones that do not know yet. The meeting server takes MOST of them and brings two
// devices together only when each names the other.
// A person with more than that is rare, but a stolen device can let in two hundred keys, and none of the others may be crowded out
// for good. So then the first half stays: the devices that are in, longest known here first. The rest share the other half
// and change places every TURN_MS. Which ones come up is a number both sides of a pair work out alike (`drawn`), so they name each
// other at the same time.
// Owns: that choice. Never: who is in (shared/person), the lines (links.ts).

import { createHash } from 'node:crypto';
import { idOf, standingOf, type Entries } from '../../shared/person/index.ts';
import { fingerprintOf, fromB64url } from '../devices/keys.ts';
import { entryId } from './line.ts';
import type { Look } from './look.ts';
import type { Notes } from './notes.ts';

export interface Pin { fp: string; pub: string }

/** What the meeting server takes as one device's peers. */
export const MOST = 64;
export const TURN_MS = 600_000;

export interface Whom {
  /** This device's key and its fingerprint; '' without a record. */
  me: string;
  fp: string;
  pins: Pin[];
  /** Who is in, by this device's list. */
  there: ReadonlySet<string>;
  /** When others come up; absent: there is room for all. */
  next?: number;
}

/** Those that are in first. */
export function whomOf({ list, me, days }: Look, { knows, told }: ReturnType<Notes['read']>, now: number): Whom {
  const fp = me ? fingerprintOf(fromB64url(me)) : '';
  if (!list || !me) return { me: me ?? '', fp, pins: [], there: new Set() };
  const { in: there, ever, finished } = standingOf(list);
  if (finished) return { me, fp, pins: [], there };
  const others = [...there].filter((key) => key !== me);
  const leaving = list.find((entry) => entry.t === 'leave' && entry.by === me);
  const keys = there.has(me) ? [...others, ...[...ever].filter((key) => key !== me && !there.has(key) && told[key] === undefined && removed(list, key))]
    : leaving ? others.filter((key) => !knows[entryId(leaving)]?.includes(key)) : [];
  const pins = (some: string[]) => some.map((pub) => ({ pub, fp: fingerprintOf(fromB64url(pub)) }));
  if (keys.length <= MOST) return { me, fp, pins: pins(keys), there };
  const seen = new Map<string, number>();
  for (const entry of list) if (entry.t === 'open' || entry.t === 'add') seen.set(entry.key, Math.min(seen.get(entry.key) ?? Infinity, days.get(idOf(entry))?.seen ?? 0));
  const stay = keys.filter((key) => there.has(key)).sort((a, b) => (seen.get(a) ?? 0) - (seen.get(b) ?? 0)).slice(0, MOST / 2); // of the same day: nearest to the first device
  const turn = Math.floor(now / TURN_MS);
  const rest = keys.filter((key) => !stay.includes(key)).map((key) => ({ key, at: drawn(me, key, turn) })).sort((a, b) => (a.at < b.at ? -1 : 1));
  return { me, fp, pins: pins([...stay, ...rest.slice(0, MOST - stay.length).map(({ key }) => key)]), there, next: (turn + 1) * TURN_MS };
}

/** The same on both sides: SHA-256, in hex, of the two keys in their order as text and the number of the turn, a line each. */
export const drawn = (one: string, other: string, turn: number): string => createHash('sha256').update(`${[one, other].sort().join('\n')}\n${turn}`).digest('hex');

/** Somebody took it out; a device that only left by itself knows that. */
const removed = (list: Entries, key: string): boolean => {
  const lone = list.some((entry) => entry.t === 'leave' && entry.by === key);
  return !lone || list.some((entry) => entry.t === 'remove' && entry.out.includes(key));
};
