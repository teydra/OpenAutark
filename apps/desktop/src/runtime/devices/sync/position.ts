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
 * `cleared`: that PC was asked once for the calls the person took out of their list (1.1.33), `terms`: once for who accepted
 * the terms. An app from before these kinds passed over their lines, and its position went past them.
 * `deviceUse`: ask once for the person's own device note, withheld by serve.ts from older clients.
 * `back`: a CEO's PC read a member's list from the start once with the app that takes a to-do off when they took it back
 * (3.1.55). One before it refused those removals, also from a member's PC that had the new app already.
 */
export interface Position { after: number; epoch: string; retry: Array<[string, string]>; first: boolean; ownRow?: true; cleared?: true; terms?: true; back?: true; deviceUse?: true }

/**
 * What a pull from `peer` starts with. One an older app saved asks by key, along with the rest, for what that app passed
 * over, the terms for each of `people` (the users' ids); the marks are saved with the answer, so a call that fails asks
 * again. `most`: what one request asks for by key; `ceos`: whether this is a CEO's PC.
 */
export function positionOf(kv: KvRepo, peer: Peer, people: readonly string[], most: number, ceos: boolean): Position {
  const saved = kv.get<Position>(POSITION_NS, peer.id);
  if (!saved) return { after: 0, epoch: '', retry: [], first: true, ownRow: true, cleared: true, terms: true, back: true, deviceUse: true };
  const asks: Position['retry'] = [];
  if (!saved.ownRow && peer.user.role !== 'ceo') asks.push(['devices', String(peer.device.n)]);
  if (!saved.cleared) asks.push([CALLS_CLEARED, CLEARED_LIST]); // another person's PC, or one without the unit, answers nothing for it
  if (!saved.terms) for (const ref of people) asks.push(['terms', ref]);
  if (!saved.deviceUse && ceos && peer.user.role === 'ceo') asks.push(['settings', 'profile.deviceUse']);
  if (saved.retry.length + asks.length > most) return saved;
  const again = !saved.back && ceos && peer.user.role !== 'ceo';
  return { ...saved, ...(again ? { after: 0 } : {}), ownRow: true, cleared: true, terms: true, back: true, deviceUse: true, retry: [...asks, ...saved.retry] };
}
