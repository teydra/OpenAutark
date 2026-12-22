// Where this device is in another one's change list (pull.ts), kept per device in kv: the place, that list's id, what is
// asked for again by its key, and whether the first run through it is still going on.
// Owns: that record, and what a pull starts with. Never: asks another device or writes what it sent (pull.ts, apply.ts).

import type { KvRepo } from '../../store/kv.ts';
import { CALLS_CLEARED, CLEARED_LIST } from './kinds/calls-cleared.ts';
import type { Peer } from './kinds/kind.ts';

/** kv: where this device is in another's list (by its mesh id), and what another has of this one (by its number). */
export const POSITION_NS = 'sync.pos';

/**
 * `ownRow`: that PC was asked once for its own devices row by its key (3.1.25 follow-up). Up to 0.3.75 a CEO's PC left a
 * member's row out when its agents switch had changed, and its position went past it – that PC never sends it again by itself.
 * `cleared`: that PC was asked once for the calls the person took out of their list (1.1.33): an app from before that kind
 * passed over the unit, and its position went past it.
 */
export interface Position { after: number; epoch: string; retry: Array<[string, string]>; first: boolean; ownRow?: true; cleared?: true }

/**
 * What a pull from `peer` starts with. One an older app saved asks by key, along with the rest, for what that app passed
 * over; the marks are saved with the answer, so a call that fails asks again. `most`: what one request asks for by key.
 */
export function positionOf(kv: KvRepo, peer: Peer, most: number): Position {
  const saved = kv.get<Position>(POSITION_NS, peer.id);
  if (!saved) return { after: 0, epoch: '', retry: [], first: true, ownRow: true, cleared: true };
  const asks: Position['retry'] = [];
  if (!saved.ownRow && peer.user.role !== 'ceo') asks.push(['devices', String(peer.device.n)]);
  if (!saved.cleared) asks.push([CALLS_CLEARED, CLEARED_LIST]); // another person's PC, or one without the unit, answers nothing for it
  if (saved.retry.length + asks.length > most) return saved;
  return { ...saved, ownRow: true, cleared: true, retry: [...asks, ...saved.retry] };
}
