// What this device is right now in its person's My ID (23.12.2026), read off the record: any company's process may ask, with
// neither the lock nor the key.
// Owns: that answer. Never: the file (record.ts), the rule (shared/person), or whether the key still opens (own.ts).

import { standingOf, type Entries } from '../../shared/person/index.ts';
import type { Looked, Seen, Unusable } from './record.ts';

/**
 * `none`: never had a My ID. `in`: one of its devices. `left`: it went itself. `out`: another device removed it. `finished`:
 * this My ID reached a limit and nobody trusts by it any more. The rest: the record itself (record.ts).
 */
export type Is = 'none' | 'in' | 'left' | 'out' | 'finished' | Unusable;

export interface Look {
  is: Is;
  /** This device's key, the person it is of, and that person's list as last known here. */
  me?: string;
  root?: string;
  list?: Entries;
  /** By `idOf` of an entry: when this device first saw it, never a date somebody else named. */
  days: ReadonlyMap<string, Seen>;
  /** A join that is not through. With `by`, that device may already have let `key` in: ask it for the list again. */
  joining?: { key: string; root?: string; by?: string };
}

export function lookOf(looked: Looked): Look {
  if (looked.is !== 'here') return { is: looked.is, days: new Map() };
  const { now, next, lists } = looked.snapshot;
  const joining = next && { joining: { key: next.key, ...(next.root ? { root: next.root, by: next.by } : {}) } };
  if (!now) return { is: 'none', days: new Map(), ...joining };
  const { list, days } = lists.get(now.root!)!; // record.ts: a key that is in stands beside its list
  const { in: there, finished } = standingOf(list);
  const left = list.some((entry) => entry.t === 'leave' && entry.by === now.key);
  return { is: finished ? 'finished' : there.has(now.key) ? 'in' : left ? 'left' : 'out', me: now.key, root: now.root, list, days, ...joining };
}
