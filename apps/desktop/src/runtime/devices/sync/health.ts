// The sync's health for STATUS.md (root/status.ts writes the line): per device of this company how many lines of this
// device's change list it has not taken yet, and when it last asked; behindSince puts the lag on the device line (mesh.ts view).
// Read from this device's own store only.
// Owns: those facts. Never: writes anything or asks another device.

import type { RuntimeServices } from '../../contracts.ts';
import '../../contracts/numbers.ts'; // services.numbers (module augmentation)
import { KvRepo } from '../../store/kv.ts';
import { Feed } from './feed.ts';
import { HAS_NS, type Has } from './pull.ts';
import { Stuck } from './stuck.ts';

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

/** What waits until its cause changes: entries this PC cannot read (not sent), entries of another device refused here. */
export function stuckCounts(db: RuntimeServices['db']): { unreadable: number; refused: number } {
  const stuck = new Stuck(db, () => 0);
  return { unreadable: stuck.list('unreadable').length, refused: stuck.list('refused').length };
}

/** How long a device may lag before its line says so: normal syncing catches up well inside it (no flicker). */
export const BEHIND_SHOW_MS = 5 * 60_000;

/** Round 16 (CEO: "links break after longer use"): since when device n has not been up to date – it has lines of this
 *  device's list left or could not read some, and its last complete ask is older than BEHIND_SHOW_MS; else undefined. */
export function behindSince(db: RuntimeServices['db'], n: number | undefined, now: number): number | undefined {
  if (n === undefined) return undefined;
  const has = new KvRepo(db).get<Has>(HAS_NS, String(n));
  if (!has || now - has.at < BEHIND_SHOW_MS) return undefined;
  return has.unread || new Feed(db, () => 0).count(has.after ?? 0) > 0 ? has.at : undefined;
}

/** The device view's part of it (devices/mesh.ts view): `behindSince` for a lagging device, nothing for this one. */
export function behindOf(db: RuntimeServices['db'], device: { self: boolean; n?: number }, now: number): { behindSince?: number } {
  const since = device.self ? undefined : behindSince(db, device.n, now);
  return since ? { behindSince: since } : {};
}
