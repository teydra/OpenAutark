// Tombstones go when every device passed them (identity-sync §3.5, P6d): a removal stays in the unit index (state null)
// only until the version vector of every device of the company that is not removed holds its stamp – then no device can
// still bring the unit back or miss its removal, and the index forgets it. A device whose vector is not known here holds
// nothing yet (it might still have the unit), so it keeps every tombstone; a removed device holds nothing back. Looked at
// whenever the vectors grew (engine onSeen), never on a timer. A kind that kept something of a removal (a home file's
// vector, kinds/home.ts) hears that its tombstone went.
// Owns: that rule. Never: removes a unit's state (the kinds did, when the removal won) or decides who is removed (numbers).

import type { DeviceEntry, Numbers } from '../../numbers/types.ts';
import type { Units } from './units.ts';
import type { Vectors } from './vector.ts';

/** Forgets every tombstone all devices passed – `forgot` tells its kind (Kind.forget) –; returns how many went. */
export function sweepTombstones(units: Units, vectors: Vectors, numbers: Pick<Numbers, 'devices'>, counts: (device: DeviceEntry) => boolean = () => true, forgot: (kind: string, key: string) => void = () => {}): number {
  const devices = numbers.devices().filter(counts).map((device) => device.n); // another company's device (counts false) keeps its own tombstones
  if (!devices.length) return 0;
  let gone = 0;
  for (const tombstone of units.tombstones()) {
    if (!devices.every((device) => vectors.holds(device, tombstone.v))) continue;
    units.forget(tombstone.kind, tombstone.key, tombstone.v);
    forgot(tombstone.kind, tombstone.key);
    gone++;
  }
  return gone;
}
