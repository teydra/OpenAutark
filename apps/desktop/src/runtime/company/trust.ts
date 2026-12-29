// Link trust for a device I have not heard of yet (identity-sync §3.2, P5 30.11.2026): trust is the devices list – a
// handshake succeeds when the other key is in my list and not removed. A device that is not in it yet (accepted by another
// device while I was off, before the sync brought its row) shows its own list row in the hello, signed by the device that
// accepted it; I take it when that signer is in my list, not removed, and may bring a device of that person (rules.ts
// mayPlace) – the same row would arrive by sync anyway. So devices pair to the company, any device can admit, and a removed
// device can neither link nor sign a row anyone takes. A new user in a row a member's device signed is a member.
// Owns: that one decision and taking the row. Never: takes a row for a key I know already (a removed one stays removed) or
// that was taken out as I was told (state.ts takenOut), a row its own device signed, or one for another key or id than the hello's.
// Who signed for it is written down (heard.ts): the device goes with them if they turn out to have been out by now.

import type { Db } from '../db/database.ts';
import type { Clock, Logger } from '../contracts.ts';
import type { Numbers } from '../numbers/types.ts';
import { rowOk } from '../../shared/company/index.ts';
import { readCompanyRows, type CompanyList } from '../../shared/link/find/row.ts';
import { DevicesRepo } from '../devices/repo.ts';
import { addedInTime, noteBrought, removalsOf } from './heard.ts';
import { deviceEntryOf, settleRows, userEntryOf } from './rows.ts';
import { isCeo, liveDevice, placeable } from './rules.ts';
import { MAX_ROWS, takenOut } from './state.ts';

/**
 * The device with key `key` and row id `claimedId` (the hello's), of kind `kind`, shows `rows`: true when one of them,
 * signed by a device of my list, is now taken – the device is in my list.
 */
export async function admitByRow(deps: { db: Db; numbers: Numbers; log: Logger; clock?: Clock }, rows: unknown, key: string, claimedId: string, kind: 'pc' | 'phone'): Promise<boolean> {
  const { numbers } = deps;
  if (numbers.deviceByKey(key) || new DevicesRepo(deps.db).get(claimedId)) return false; // known: never through a row
  const shown = await Promise.all((Array.isArray(rows) ? rows : []).slice(0, MAX_ROWS).map((value) => rowOk(value)));
  const sound = shown.filter((row) => row !== undefined && row.device.key === key && row.device.ref === claimedId && row.by !== key && row.device.kind === kind).map((row) => row!);
  for (const row of sound) {
    const signer = liveDevice(numbers, row.by);
    if (!signer) continue;
    const role = row.user && isCeo(numbers.user(signer.user)) ? row.user.role : 'member';
    const theirs = { users: row.user ? [{ ...userEntryOf(row.user), role }] : [], devices: [deviceEntryOf(row.device)] };
    if (!placeable(numbers, signer.user, theirs).length || takenOut(deps.db, numbers, theirs.devices[0]!)) continue;
    try {
      numbers.take(theirs, (entry) => addedInTime(deps.db, numbers, entry, deps.clock?.now()));
    } catch (error) {
      deps.log.warn('a device row from a hello was not taken', { error: String((error as Error)?.message ?? error) });
      return false;
    }
    settleRows(deps.db, numbers, [{ key }], deps.log);
    const taken = Boolean(liveDevice(numbers, key));
    if (taken && deps.clock) noteBrought(deps.db, numbers, key, sound.map((one) => one.by).filter((by) => liveDevice(numbers, by)), deps.clock.now(), true);
    if (taken) deps.log.info('device taken from its signed row', { deviceId: claimedId, by: numbers.deviceByKey(row.by)?.n });
    return taken;
  }
  return false;
}

/**
 * 29.12.2026: the device with key `key` came to the door on the public relays (rendezvous/first-meeting.ts) and shows who let
 * it in: a chain of rows, the first of them signed by a device of my list, the last one its own. Every device of a chain that
 * holds is taken as `admitByRow` takes it, in its order; true: the one at the door is in my list now.
 */
export async function admitRows(deps: { db: Db; numbers: Numbers; log: Logger; clock?: Clock }, rows: readonly unknown[], key: string): Promise<boolean> {
  const { db, numbers } = deps, me = numbers.self()?.user;
  if (me === undefined || (rows.at(-1) as { device?: { key?: unknown } } | null | undefined)?.device?.key !== key) return false; // before any signature is checked
  const list: CompanyList = {
    me,
    users: numbers.users().map(({ n, ref, kind, role, status }) => ({ n, ref, kind, role, status })),
    // Removed or held: it stands in the list, but nothing it signed counts
    devices: numbers.devices({ withRemoved: true }).flatMap((one) => (one.key ? [{ user: one.user, key: one.key, ref: one.ref ?? '', ...(liveDevice(numbers, one.key) ? {} : { removed: true as const }) }] : [])),
    out: removalsOf(db).map((one) => one.key).filter((out) => !liveDevice(numbers, out)),
  };
  const read = await readCompanyRows(rows, key, list);
  if ('no' in read) return false;
  for (const row of read.rows) if (row.device.kind === 'web' || !await admitByRow(deps, [row], row.device.key, row.device.ref, row.device.kind)) return false;
  return true;
}