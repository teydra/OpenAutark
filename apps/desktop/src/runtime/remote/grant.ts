// The new device's side of an accepted pairing (identity-sync §3.4 steps 4–5, P5 30.11.2026): the grant opened with the
// session key (join.ts) is checked – the certificate is for this device's key and signed by the company key handed over,
// the row about this device is signed by the device that accepted and names the same numbers – and applied: the company
// key is this device's now, its person's acceptance of the terms is kept, the lists come in through the numbers door (join: this device is device n of user u there),
// every device row gets its relation and addresses (company/rows.ts), the row and the removals are kept, the company's
// name becomes this company's (a fresh folder finishes its first run), and every PC of the list is dialed – each takes
// this device by the row it shows in the hello (company/trust.ts). Sync brings everything else.
// CEO 21.12.2026: nor one for a company another company folder on this PC holds already (already-here.ts).
// Owns: checking and applying a grant on a PC. Never: applies a grant whose certificate or row does not hold, one for
// another key, or one of another company than the one asked.

import type { Db } from '../db/database.ts';
import type { Clock, Logger, RuntimeServices } from '../contracts.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { certOk, rowOk, type RowDevice, type RowUser } from '../../shared/company/index.ts';
import type { Company } from '../company/index.ts';
import { noteJoined } from '../company/heard.ts';
import { joinCompany } from '../company/joined.ts';
import { deviceEntryOf, settleRows, userEntryOf } from '../company/rows.ts';
import type { Numbers } from '../numbers/types.ts';
import { clearRemovedHere, removedHere } from '../devices/removed-here.ts';
import { DevicesRepo } from '../devices/repo.ts';
import type { JoinerInfo } from '../devices/pair-proof.ts';
import type { TermsRecord } from '../../shared/model/terms.ts';
import { termsRecord } from '../root/terms.ts';

export interface GrantDeps {
  db: Db;
  bus: Pick<RuntimeServices['bus'], 'emit'>;
  clock: Pick<Clock, 'now'>;
  log: Logger;
  company: Pick<Company, 'keys' | 'state' | 'selfKey' | 'changed'>;
  numbers(): Numbers | undefined;
  /** This device's row id on the link (devices/identity.ts). */
  selfId: string;
  /** The company's name, – a Company ID join – the name proposed for this device's person and, as it came, their time zone; finishes a first run. */
  named(company: string, person?: string, zone?: unknown): void;
  /** Dials a PC of the list now (devices/mesh.ts linked 'joiner'). */
  dial(deviceId: string): void;
  /** Why this device may not join the company with this key: another company folder on this PC holds it (already-here.ts). */
  alreadyHere?(company: string): string | undefined;
  /** This device's person accepted the terms on another device before (people/terms.ts): kept before the first run ends. */
  terms?(ref: string, record: TermsRecord): void;
}

const fail = (why: string) => new WorkforceError('forbidden', `The company's answer does not hold: ${why}.`);
type GrantDevice = RowDevice & { addresses?: unknown };

/** Why this device may not join another company (it is in one with linked devices), else undefined. */
export function joinRefusal(db: Db, company: Pick<Company, 'keys'>): string | undefined {
  const linked = new DevicesRepo(db).list().some((record) => !record.self && record.status !== 'revoked');
  const id = company.keys.companyId() ?? company.keys.storedCompanyId(); // 5.1.7: a stored key counts while the keychain is slow
  return linked && id ? `This device is in a company already (Company ID ${id}). To join another, use "+" in the profile menu.` : undefined;
}

/** Checks the grant from the device `holder` and applies it here. `asked`: the key of the company the request went to. */
export async function applyGrant(deps: GrantDeps, value: unknown, holder: JoinerInfo, name?: string, asked?: string): Promise<void> {
  const grant = (value ?? {}) as { company?: { key?: { pub?: unknown }; name?: unknown }; cert?: unknown; row?: unknown; me?: { user?: unknown; device?: unknown }; users?: unknown; devices?: unknown; removed?: unknown; terms?: unknown; timezone?: unknown };
  const numbers = deps.numbers();
  if (!numbers) throw new WorkforceError('unavailable', 'This device has no numbers yet.');
  const companyPub = typeof grant.company?.key?.pub === 'string' ? grant.company.key.pub : '';
  if (asked && companyPub !== asked) throw fail('it is of another company than the one asked');
  const there = companyPub ? deps.alreadyHere?.(companyPub) : undefined; // checked again here: nothing of it is kept
  if (there) throw new WorkforceError('conflict', there);
  const cert = await certOk(grant.cert, deps.company.selfKey);
  const row = await rowOk(grant.row);
  const me = { user: Number(grant.me?.user), device: Number(grant.me?.device) };
  if (!cert || cert.company !== companyPub) throw fail('the certificate is not for this device');
  if (!row || row.by !== holder.pub || row.device.key !== deps.company.selfKey || row.device.ref !== deps.selfId) throw fail('the device row is not signed by the device that accepted');
  if (cert.user !== me.user || cert.device !== me.device || row.device.n !== me.device || row.device.user !== me.user) throw fail('the numbers differ');
  const users = (Array.isArray(grant.users) ? grant.users : []).slice(0, 10_000) as RowUser[];
  const devices = (Array.isArray(grant.devices) ? grant.devices : []).slice(0, 10_000) as GrantDevice[];
  if (!devices.some((device) => device?.key === holder.pub)) throw fail('the device that accepted is not in its own list');
  if (!(await deps.company.keys.take(grant.company?.key, true)) && deps.company.keys.pub() !== companyPub) throw fail('the company key does not open');
  const valid = devices.filter((device) => device && typeof device.key === 'string' && typeof device.ref === 'string' && Number.isSafeInteger(device.n));
  joinCompany(deps.db, numbers, { users: users.filter((user) => user && Number.isSafeInteger(user.n) && typeof user.ref === 'string').map(userEntryOf), devices: valid.map(deviceEntryOf) }, me);
  noteJoined(deps.db, numbers, holder.pub, valid.map((device) => device.key), deps.clock.now());
  const wasOut = removedHere(deps.db);
  clearRemovedHere(deps.db); // in the company again: an old mark is over, and only now – a join that failed leaves it
  if (wasOut) deps.bus.emit('numbers.changed', { list: 'devices', n: me.device }); // the join told it while the mark still stood: what waited for the agents here runs only now (dispatcher.ts)
  settleRows(deps.db, numbers, valid.map((device) => ({
    key: device.key,
    addresses: device.key === holder.pub ? holder.addresses : Array.isArray(device.addresses) ? device.addresses.filter((item): item is string => typeof item === 'string') : [],
  })), deps.log);
  deps.company.state.keepRow(row);
  for (const removal of (Array.isArray(grant.removed) ? grant.removed : []).slice(0, 256)) await deps.company.state.takeRemoval(numbers, removal, { all: true });
  const terms = termsRecord(grant.terms);
  const mine = numbers.user(me.user)?.ref;
  if (terms && mine) deps.terms?.(mine, terms);
  deps.named(typeof grant.company?.name === 'string' ? grant.company.name.trim().slice(0, 80) : '', name, grant.timezone);
  deps.company.changed();
  const repo = new DevicesRepo(deps.db);
  for (const device of valid) {
    const record = device.key === deps.company.selfKey ? undefined : repo.get(device.ref);
    if (record?.kind === 'pc' && !record.revokedAt) deps.dial(record.id);
  }
  deps.log.info('joined a company', { user: me.user, device: me.device, devices: valid.length });
}
