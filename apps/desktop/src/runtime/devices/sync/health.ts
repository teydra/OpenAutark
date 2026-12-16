// The sync's health for STATUS.md (root/status.ts writes the line): per device of this company how many lines of this
// device's change list it has not taken yet, and when it last asked. Read from this device's own store only.
// Owns: those facts. Never: writes anything or asks another device.

import type { RuntimeServices } from '../../contracts.ts';
import '../../contracts/numbers.ts'; // services.numbers (module augmentation)
import { KvRepo } from '../../store/kv.ts';
import { Feed } from './feed.ts';
import { HAS_NS, type Has } from './pull.ts';

/** Per device of this company (not this one, not removed): its number and name, how far behind it is, when it last asked, and the lines its last answer could not read here. */
export function syncHealth(s: Pick<RuntimeServices, 'db' | 'numbers'>): Array<{ n: number; name: string; behind: number; linkedAt?: number; unread?: number }> {
  const numbers = s.numbers;
  const me = numbers?.self();
  if (!numbers || !me) return [];
  const feed = new Feed(s.db, () => 0);
  const kv = new KvRepo(s.db);
  return numbers.devices().filter((device) => device.n !== me.device).map((device) => {
    const has = kv.get<Has>(HAS_NS, String(device.n));
    return { n: device.n, name: device.name, behind: feed.count(has?.after ?? 0), ...(has ? { linkedAt: has.at } : {}), ...(has?.unread ? { unread: has.unread } : {}) };
  });
}
