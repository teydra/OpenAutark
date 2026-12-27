// The sync's health for STATUS.md (root/status.ts writes the line): per device of this company how many lines of this
// device's change list it has not taken yet, and when it last asked; behindSince puts the lag on the device line (mesh.ts view).
// Also the files here that are still to come from a device over the meeting server (lane.ts): counted there, by name in
// STATUS.md. Read from this device's own store and lane only.
// Owns: those facts. Never: writes anything or asks another device.

import type { Device } from '../../../shared/model/devices.ts';
import type { RuntimeServices } from '../../contracts.ts';
import '../../contracts/numbers.ts'; // services.numbers (module augmentation)
import { KvRepo } from '../../store/kv.ts';
import { Feed } from './feed.ts';
import { waitingFiles, waitingOf } from './lane.ts';
import type { WaitingFile } from './lane-files.ts';
import { HAS_NS, type Has } from './pull.ts';
import { Stuck } from './stuck.ts';

/** Per device of this company (not this one, not removed): its number and name, how far behind it is, when it last asked, the lines its last answer could not read here, and the files still to come from it: over the meeting server, or not taken at their last try. */
export function syncHealth(s: Pick<RuntimeServices, 'db' | 'numbers' | 'devices'>): Array<{ n: number; name: string; behind: number; linkedAt?: number; unread?: number; waiting?: WaitingFile[] }> {
  const numbers = s.numbers;
  const me = numbers?.self();
  if (!numbers || !me) return [];
  const feed = new Feed(s.db, () => 0);
  const kv = new KvRepo(s.db);
  const waiting = new Map(s.devices.list().map((device) => [device.n, waitingFiles(s.db, device.id).filter(({ failed }) => failed || device.via === 'tunnel')]));
  return numbers.devices().filter((device) => device.n !== me.device).map((device) => {
    const has = kv.get<Has>(HAS_NS, String(device.n)), files = waiting.get(device.n);
    return { n: device.n, name: device.name, behind: feed.count(has?.after ?? 0, device.kind !== 'pc'), ...(has ? { linkedAt: has.at } : {}), ...(has?.unread ? { unread: has.unread } : {}), ...(files?.length ? { waiting: files } : {}) };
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
export function behindSince(db: RuntimeServices['db'], n: number | undefined, now: number, skipFolders = false): number | undefined {
  if (n === undefined) return undefined;
  const has = new KvRepo(db).get<Has>(HAS_NS, String(n));
  if (!has || now - has.at < BEHIND_SHOW_MS) return undefined;
  const feed = new Feed(db, () => 0);
  const latest = feed.latest(), after = has.after ?? 0;
  return has.unread || (after < latest && (!skipFolders || !feed.onlyFolders(after, latest))) ? has.at : undefined;
}

/** The device view's part of it (devices/mesh.ts view): `behindSince` for a lagging device, nothing for this one. */
export function behindOf(db: RuntimeServices['db'], device: Pick<Device, 'self' | 'n' | 'kind'>, now: number): { behindSince?: number } {
  const since = device.self ? undefined : behindSince(db, device.n, now, device.kind !== 'pc');
  return since ? { behindSince: since } : {};
}

/** 16.1.4: the files here still to come from a device whose link runs over the meeting server (mesh.ts view). On a direct one they are on their way: nothing to say. */
export function waitsOf(db: RuntimeServices['db'], id: string, via: Device['via']): Pick<Device, 'waiting'> {
  const waiting = via === 'tunnel' ? waitingOf(db, id) : undefined;
  return waiting ? { waiting } : {};
}
