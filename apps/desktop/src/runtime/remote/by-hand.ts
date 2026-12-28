// Devices of this PC's person that they let in themselves on it, by key: their Accept here, or their tap on one that another
// company of theirs here has proven. A version before 23.12.2026 kept an Accept for the whole account in the same place.
// Owns: kv 'profile-pc' and 'profile-phone', written at an Accept (accept.ts), read for who may hear of the person's other
// companies (profile-pc.ts proven) and for who let a device in (company/state.ts listed). Never: decides either.

import type { Db } from '../db/database.ts';
import type { DeviceEntry } from '../numbers/types.ts';
import { KvRepo } from '../store/kv.ts';

const HAND = { pc: 'profile-pc', phone: 'profile-phone' } as const;
const place = (kind: DeviceEntry['kind']): string => HAND[kind === 'pc' ? 'pc' : 'phone'];

/** How that device came in (accept.ts): `byHand` as above; a new one that came any other way (another device's Accept, an agent's, a join code) has no proof. */
export function keepHand(db: Db, { kind, key, addedAt }: Pick<DeviceEntry, 'kind' | 'key' | 'addedAt'>, byHand: boolean): void {
  const kv = new KvRepo(db);
  if (byHand) kv.set(place(kind), key, [], addedAt); else kv.delete(place(kind), key);
}

/** Whether the device with this key was let in by hand here. */
export const cameByHand = (db: Db, kind: 'pc' | 'phone', key: string): boolean => new KvRepo(db).has(place(kind), key);

/** The same, and when: the time that device was added then. */
export const handAt = (db: Db, { kind, key }: Pick<DeviceEntry, 'kind' | 'key'>): number | undefined =>
  (key ? new KvRepo(db).list(place(kind), key).find((one) => one.key === key)?.updatedAt : undefined);
