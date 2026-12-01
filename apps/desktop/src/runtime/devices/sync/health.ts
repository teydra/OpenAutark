// The sync's health for STATUS.md (identity-sync P6; root/status.ts writes the line): per device of this company how many
// changes this device holds that the other's vector does not show yet (counted per source as the difference of the two
// counters – an upper bound: changes it may not have count too), and when its last link-up with this device was complete
// (kv 'sync.linked', written by the engine). Read from this device's own store only.
// Owns: those facts. Never: writes anything or asks another device.

import type { RuntimeServices } from '../../contracts.ts';
import '../../contracts/numbers.ts'; // services.numbers (module augmentation)
import { KvRepo } from '../../store/kv.ts';
import { Vectors } from './vector.ts';

export const LINKED_NS = 'sync.linked';

/** Per device of this company (not this one, not removed): its number and name, how far behind it looks, its last complete link-up. */
export function syncHealth(s: Pick<RuntimeServices, 'db' | 'numbers'>): Array<{ n: number; name: string; behind: number; linkedAt?: number }> {
  const numbers = s.numbers;
  const me = numbers?.self();
  if (!numbers || !me) return [];
  const vectors = new Vectors(s.db);
  const own = vectors.of(me.device);
  const kv = new KvRepo(s.db);
  return numbers.devices().filter((device) => device.n !== me.device).map((device) => {
    const theirs = vectors.of(device.n);
    const behind = Object.entries(own).reduce((sum, [source, counter]) => sum + Math.max(0, counter - (theirs[source] ?? 0)), 0);
    const linkedAt = kv.get<number>(LINKED_NS, String(device.n));
    return { n: device.n, name: device.name, behind, ...(typeof linkedAt === 'number' ? { linkedAt } : {}) };
  });
}
