// Which linked device is really this person's own, and may therefore hear of their other companies.
// Owns: the reading of the device list for that (ownPc) and whether it is proven here (proven, provenPc). The proof is kept in by-hand.ts.
// Never: trusts the list alone for a member, or beside another CEO; a device's own words prove nothing.
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { PC_WORD } from '../accounts/signer.ts';
import { broughtOf } from '../company/brought.ts';
import { isCeo, liveDevice, severalCeos } from '../company/rules.ts';
import type { Db } from '../db/database.ts';
import type { DeviceRecord } from '../devices/repo.ts';
import { deviceKey, givenAt, giftOf } from '../devices/sync/kinds/assigned.ts';
import type { DeviceEntry, Numbers } from '../numbers/types.ts';
import { KvRepo } from '../store/kv.ts';
import { cameByHand } from './by-hand.ts';

/** This company among the person's others: the PC's companies and its own numbers. */
export interface Here { app: Pick<AppInfo, 'dataDir' | 'companies'>; db: Db; numbers?: Numbers }
export type Linked = Pick<DeviceRecord, 'kind' | 'publicKey' | 'revokedAt' | 'status'> | undefined;

/**
 * The linked PC `record` as the devices list has it: this company's own person's PC, listed, not removed, on hold or revoked, with
 * its name there and that person's (it may be empty). The list alone proves nothing (a member's PC can add an entry to it):
 * what tells of the person's other companies, their plans among it, also needs a proof kept here (proven).
 */
export function listedAsOwn({ numbers }: Pick<Here, 'numbers'>, record: Linked): { pub: string; name: string; person: string } | undefined {
  const user = numbers?.self()?.user;
  const pub = record?.publicKey;
  if (!numbers || !user || !pub || record.kind !== 'pc' || record.revokedAt !== undefined || record.status === 'revoked') return undefined;
  const listed = liveDevice(numbers, pub);
  const owner = numbers.user(user);
  if (!listed || listed.user !== user || listed.kind !== 'pc' || !owner || owner.status === 'removed') return undefined;
  return { pub, name: listed.name, person: owner.name.trim() };
}

/** That PC, when its person has a name: a company here is asked for them by it. */
export function ownPc(here: Here, record: Linked): { pub: string; name: string; person: string } | undefined {
  const own = listedAsOwn(here, record);
  return own?.person ? own : undefined;
}

/**
 * Whether a device the list has as this person's really is, so that it may hear of their other companies. For the only CEO
 * the list is enough: it takes a device of theirs from their own devices alone (company/rules.ts mayPlace), save one that came
 * by another person's (byAnother). For a member, or beside another CEO, a CEO's device can bring one in this person's name.
 * Then it takes "It is mine", said here about that PC, or their own Accept on this PC. "Not mine" always refuses.
 */
export function proven({ db, numbers }: Pick<Here, 'db' | 'numbers'>, kind: 'pc' | 'phone', pub: string): boolean {
  const kv = new KvRepo(db);
  const word = kind === 'pc' ? kv.get<boolean>(PC_WORD, pub) : undefined;
  if (word !== undefined) return word;
  const onlyCeo = numbers !== undefined && isCeo(numbers.user(numbers.self()?.user ?? 0)) && !severalCeos(numbers);
  return (onlyCeo && !byAnother(db, numbers, pub)) || cameByHand(db, kind, pub);
}

/**
 * Whether another person's device added this one or brought it into the list here, a removed one too: by whose it was then, as
 * a device may be given away later. Not the device this PC joined through, nor one that a device of their own brought as well.
 */
function byAnother(db: Db, numbers: Numbers, pub: string): boolean {
  const self = numbers.self()!;
  const entry = pub ? numbers.deviceByKey(pub) : undefined;
  if (!entry || entry.n === numbers.device(self.device)?.addedBy) return false;
  const own = numbers.user(self.user)?.ref;
  const others = (device: DeviceEntry | undefined): boolean => device !== undefined
    && ((givenAt(db, deviceKey(device)) ?? 0) > entry.addedAt ? giftOf(db, deviceKey(device)).from : numbers.user(device.user)?.ref) !== own;
  const brought = (broughtOf(db)[pub]?.by ?? []).map((key) => numbers.deviceByKey(key)).filter((device) => device !== undefined);
  return (entry.addedBy !== undefined && others(numbers.device(entry.addedBy))) || (brought.length > 0 && brought.every(others));
}

/** The person's own PC that may hear of their other companies here, and get one. */
export function provenPc(here: Here, record: Linked): ReturnType<typeof ownPc> {
  const own = ownPc(here, record);
  return own && proven(here, 'pc', own.pub) ? own : undefined;
}
