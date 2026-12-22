// Where this device is in another one's change list (pull.ts), kept per device in kv: the place, that list's id, what is
// asked for again by its key, and whether the first run through it is still going on.
// Owns: that record, and what a pull starts with. Never: asks another device or writes what it sent (pull.ts, apply.ts).

import type { KvRepo } from '../../store/kv.ts';
import type { Peer } from './kinds/kind.ts';

/** kv: where this device is in another's list (by its mesh id), and what another has of this one (by its number). */
export const POSITION_NS = 'sync.pos';

/**
 * `ownRow`: that PC was asked once for its own devices row by its key (3.1.25 follow-up). Up to 0.3.75 a CEO's PC left a
 * member's row out when its agents switch had changed, and its position went past it – that PC never sends it again by itself.
 * `terms`: that PC was asked once who accepted the terms. An app from before the kind left its lines out as unknown, and
 * its position went past them.
 */
export interface Position { after: number; epoch: string; retry: Array<[string, string]>; first: boolean; ownRow?: true; terms?: true }

/**
 * What a pull from `peer` starts with. One an older app saved asks for a member's PC's own row and for the acceptances of
 * `people` (the users' ids) along with the rest; the marks are saved with the answer, so a call that fails asks again.
 * `most`: what one request asks for by key.
 */
export function positionOf(kv: KvRepo, peer: Peer, people: readonly string[], most: number): Position {
  const saved = kv.get<Position>(POSITION_NS, peer.id);
  if (!saved) return { after: 0, epoch: '', retry: [], first: true, ownRow: true, terms: true };
  if ((saved.ownRow && saved.terms) || saved.retry.length >= most) return saved;
  const asked: Position['retry'] = [];
  if (!saved.ownRow && peer.user.role !== 'ceo') asked.push(['devices', String(peer.device.n)]);
  if (!saved.terms) for (const ref of people) asked.push(['terms', ref]);
  return { ...saved, ownRow: true, terms: true, retry: [...asked.slice(0, most - saved.retry.length), ...saved.retry] };
}
