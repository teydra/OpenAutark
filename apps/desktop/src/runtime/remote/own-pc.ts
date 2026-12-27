// Which linked device is really this person's own, and may therefore hear of their other companies.
// Owns: the reading of the device list for that (ownPc) and the proof kept on this PC (keepHand, proven, provenPc).
// Never: trusts the list alone for a member, or beside another CEO; a device's own words prove nothing.
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { PC_WORD } from '../accounts/signer.ts';
import { isCeo, severalCeos } from '../company/rules.ts';
import type { Db } from '../db/database.ts';
import type { DeviceRecord } from '../devices/repo.ts';
import type { DeviceEntry, Numbers } from '../numbers/types.ts';
import { KvRepo } from '../store/kv.ts';

/** This company among the person's others: the PC's companies and its own numbers. */
export interface Here { app: Pick<AppInfo, 'dataDir' | 'companies'>; db: Db; numbers?: Numbers }
export type Linked = Pick<DeviceRecord, 'kind' | 'publicKey' | 'revokedAt' | 'status'> | undefined;

/**
 * The linked PC `record` as the devices list has it: this company's own person's PC, listed, not removed or revoked, with
 * its name there and that person's (it may be empty). The list alone proves nothing (a member's PC can add an entry to it):
 * what tells of the person's other companies, their plans among it, also needs a proof kept here (proven).
 */
export function listedAsOwn({ numbers }: Pick<Here, 'numbers'>, record: Linked): { pub: string; name: string; person: string } | undefined {
  const user = numbers?.self()?.user;
  const pub = record?.publicKey;
  if (!numbers || !user || !pub || record.kind !== 'pc' || record.revokedAt !== undefined || record.status === 'revoked') return undefined;
  const listed = numbers.deviceByKey(pub);
  const owner = numbers.user(user);
  if (!listed || listed.removedAt !== undefined || listed.user !== user || listed.kind !== 'pc' || !owner || owner.status === 'removed') return undefined;
  return { pub, name: listed.name, person: owner.name.trim() };
}

/** That PC, when its person has a name: a company here is asked for them by it. */
export function ownPc(here: Here, record: Linked): { pub: string; name: string; person: string } | undefined {
  const own = listedAsOwn(here, record);
  return own?.person ? own : undefined;
}

/**
 * Devices of this PC's person that they let in themselves on it, by key: their Accept here, or their tap on one that another
 * company of theirs here has proven. A version before 23.12.2026 kept an Accept for the whole account in the same place.
 */
const HAND = { pc: 'profile-pc', phone: 'profile-phone' } as const;
/** How that device came in (accept.ts): `byHand` as above; a new one that came any other way (another device's Accept, an agent's, a join code) has no proof. */
export function keepHand(db: Db, { kind, key, addedAt }: Pick<DeviceEntry, 'kind' | 'key' | 'addedAt'>, byHand: boolean): void {
  const ns = HAND[kind === 'pc' ? 'pc' : 'phone'];
  const kv = new KvRepo(db);
  if (byHand) kv.set(ns, key, [], addedAt); else kv.delete(ns, key);
}

/**
 * Whether a device the list has as this person's really is, so that it may hear of their other companies. For the only CEO
 * the list is enough: it takes a device of theirs from their own devices alone (company/rules.ts mayPlace). For a member, or
 * beside another CEO, a CEO's device can bring one in this person's name: then it takes "It is mine", said here about that
 * PC, or their own Accept on this PC. "Not mine" always refuses.
 */
export function proven({ db, numbers }: Pick<Here, 'db' | 'numbers'>, kind: 'pc' | 'phone', pub: string): boolean {
  const kv = new KvRepo(db);
  const word = kind === 'pc' ? kv.get<boolean>(PC_WORD, pub) : undefined;
  if (word !== undefined) return word;
  const onlyCeo = numbers !== undefined && isCeo(numbers.user(numbers.self()?.user ?? 0)) && !severalCeos(numbers);
  return onlyCeo || kv.has(HAND[kind], pub);
}

/** The person's own PC that may hear of their other companies here, and get one. */
export function provenPc(here: Here, record: Linked): ReturnType<typeof ownPc> {
  const own = ownPc(here, record);
  return own && proven(here, 'pc', own.pub) ? own : undefined;
}
