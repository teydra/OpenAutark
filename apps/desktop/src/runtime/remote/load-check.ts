// The company judges an ask against its own current lists. A tie identifies a device; it grants no rights.
// Owns: this decision and the reasons that can go back. Never: reads a peer's lists or links a device.

import { standingOf, type Entries } from '../../shared/person/index.ts';
import type { DeviceEntry } from '../numbers/types.ts';
import { askOk, type Load } from '../person/companies/ask.ts';
import type { Tie } from '../person/companies/ties.ts';

export interface Check {
  ask: Load; peer: string; me: string; company: string; n: string; list: Entries;
  allowed: boolean; connected: boolean; setup: boolean; gone: boolean; loading: boolean; claim: boolean; full: boolean;
  rows: DeviceEntry[]; ties: Tie[]; self: string; user: number;
  own(row: DeviceEntry): boolean;
  left(row: DeviceEntry): boolean;
  /** On hold here (company/rules.ts heldDevice): listed, and without a say until somebody lets it go. */
  held(row: DeviceEntry): boolean;
}
export interface No {
  reason: 'late' | 'claim' | 'gone' | 'loading' | 'rights' | 'removed' | 'below' | 'accept' | 'busy';
  code?: string; at?: number; above?: string;
}

/** All ways up, not just chainOf's shortest. A second introduction must not hide an earlier one. */
export function ancestors(list: Entries, peer: string): Set<string> {
  const keys = new Set([peer]);
  for (const key of keys) for (const entry of list) if (entry.t === 'add' && entry.key === key) keys.add(entry.by);
  return keys;
}

export function mayLoad(c: Check): No | { reason: 'yes' } {
  const { me, peer, list, company, user, rows } = c;
  const ask = askOk(c.ask, peer, me, company, c.n);
  if (!ask) return { reason: 'late' };
  const standing = standingOf(list);
  if (standing.finished || !standing.in.has(me) || !standing.in.has(peer)) return { reason: 'late' };
  if (c.claim) return { reason: 'claim' };
  if (c.loading) return { reason: 'loading' };
  const live = (row: DeviceEntry) => row.user === user && row.removedAt === undefined && !c.held(row);
  if (c.gone || !rows.some((row) => row.key === c.self && live(row))) return { reason: 'gone' };
  if (!c.connected || !c.setup || !c.allowed) return { reason: 'rights' };

  const ties = (row: DeviceEntry) => c.ties.filter((t) => t.company === company && t.device === row.key && t.ref === row.ref);
  const above = ancestors(list, peer);
  const kept = (key: string) => list.some((e) => e.t === 'remove' && e.out.includes(key) && e.stay.includes(peer) &&
    standing.in.has(e.by) && rows.some((row) => live(row) && ties(row).some((t) => t.person === e.by)));
  let no: No | undefined;
  for (const row of rows) {
    if (row.key === ask.device || row.ref === ask.ref) {
      if (row.key === c.self || row.key !== ask.device || row.ref !== ask.ref || row.user !== user || row.kind !== ask.kind) return { reason: 'rights' };
      if (row.removedAt !== undefined) return { reason: 'removed', at: row.removedAt };
      if (ties(row).some((t) => t.person !== peer)) return { reason: 'rights' };
    }
    if (row.user !== user || c.own(row)) continue;
    const known = ties(row);
    if (row.removedAt === undefined) {
      // Letting it go is decided here, not by a tap elsewhere (standing.ts), so it brings in nobody and gets no second place. The asked place itself: accept.ts grantFor.
      if (row.key !== ask.device && c.held(row) && (!known.length || known.some(({ person }) => above.has(person) && !kept(person)))) no ??= { reason: 'accept' };
      continue;
    }
    if (c.left(row)) continue;
    if (!known.length) no ??= { reason: 'accept' };
    for (const { person } of known) {
      if (person === peer) return { reason: 'removed', at: row.removedAt };
      if (above.has(person) && !kept(person)) no = { reason: 'below', above: row.name, at: row.removedAt };
    }
  }
  // A place without its tie would later count as this device's own goodbye. The ordinary join needs no tie.
  return no ?? { reason: c.full ? 'accept' : 'yes' };
}
