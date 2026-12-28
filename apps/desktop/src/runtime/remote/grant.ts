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

import { KvRepo } from '../store/kv.ts';
import type { Db } from '../db/database.ts';
import type { Clock, Logger } from '../contracts.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { certOk, rowOk, type RowDevice, type RowUser } from '../../shared/company/index.ts';
import type { Company } from '../company/index.ts';
import { restoreHolds, writeJoined } from '../company/heard.ts';
import { leaveHome } from '../onboarding/user-home.ts';
import { joinCompany } from '../company/joined.ts';
import { deviceEntryOf, settleRows, userEntryOf } from '../company/rows.ts';
import type { Numbers } from '../numbers/types.ts';
import { clearRemovedHere } from '../devices/removed-here.ts';
import { DevicesRepo } from '../devices/repo.ts';
import type { JoinerInfo } from '../devices/pair-proof.ts';
import type { TermsRecord } from '../../shared/model/terms.ts';
import { termsRecord } from '../root/terms.ts';

export interface GrantDeps {
  db: Db;
  rejoined?(company: string): void;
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
  if (linked && !id && (company.keys.has() || company.keys.stored())) return 'This device is in a company already. To join another, use "+" in the profile menu.';
  return linked && id ? `This device is in a company already (Company ID ${id}). To join another, use "+" in the profile menu.` : undefined;
}

/** A local tap, not data from a peer. Recheck after the last wait and again in the write transaction. */
export interface LocalFollow {
  operation: string;
  check(): void;
  current(): void;
}

/** Checks the grant from the device `holder` and applies it here. `asked`: the key of the company the request went to. */
export async function applyGrant(deps: GrantDeps, value: unknown, holder: JoinerInfo, name?: string, asked?: string, follow?: LocalFollow): Promise<void> {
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
  const writeKey = await deps.company.keys.prepare(grant.company?.key, true);
  if (!writeKey && deps.company.keys.pub() !== companyPub) throw fail('the company key does not open');
  const valid = devices.filter((device) => device && typeof device.key === 'string' && typeof device.ref === 'string' && Number.isSafeInteger(device.n));
  const people = users.filter((user) => user && Number.isSafeInteger(user.n) && typeof user.ref === 'string').map(userEntryOf);
  const terms = termsRecord(grant.terms);
  const mine = people.find((user) => user.n === me.user)?.ref;
  // Only what cannot be reconstructed locally. In particular never write the grant itself (it contains a private key).
  const rest: Left = {
    company: companyPub, title: typeof grant.company?.name === 'string' ? grant.company.name.trim().slice(0, 80) : '',
    ...(name ? { name } : {}), ...(typeof grant.timezone === 'string' ? { zone: grant.timezone } : {}),
    ...(terms && mine ? { accepted: { ref: mine, terms } } : {}),
    rows: valid.map((device) => ({
      key: device.key,
      addresses: device.key === holder.pub ? holder.addresses : Array.isArray(device.addresses) ? device.addresses.filter((item): item is string => typeof item === 'string') : [],
    })),
    removed: (Array.isArray(grant.removed) ? grant.removed : []).slice(0, 256).map((item) => {
      const { by, key, at, sig } = item ?? {};
      return { by, key, at, sig };
    }),
  };
  follow?.check();
  leaveHome(deps.db, () => joinCompany(deps.db, numbers, { users: people, devices: valid.map(deviceEntryOf) }, me, () => {
    if (follow) {
      follow.current();
      new KvRepo(deps.db).set('company', 'loading', follow.operation, Date.now());
    }
    writeKey?.();
    clearRemovedHere(deps.db); // never in a replay: the PC may since have been taken out again
    deps.company.state.keepRow(row); // a replay must not replace a more recent row
    writeJoined(deps.db, numbers, holder.pub, valid.map((device) => device.key), deps.clock.now());
    const kv = new KvRepo(deps.db);
    kv.delete('company', 'after-rejoin'); // a new admission supersedes even the leaves made since the last one
    kv.set('company', 'joining', rest, Date.now());
  }));
  restoreHolds(deps.db, numbers); // after the commit: it ends and makes links. After a crash the start does it (company/index.ts)
  await finishGrant(deps);
  const repo = new DevicesRepo(deps.db);
  for (const device of valid) {
    const record = device.key === deps.company.selfKey ? undefined : repo.get(device.ref);
    if (record?.kind === 'pc' && !record.revokedAt) deps.dial(record.id);
  }
  deps.log.info('joined a company', { user: me.user, device: me.device, devices: valid.length });
}

export interface JoinSetup {
  company: string; title: string; name?: string; zone?: string; namedHere?: true;
}

interface Left extends JoinSetup {
  rows: Array<{ key: string; addresses?: string[] }>;
  removed: unknown[];
  accepted?: { ref: string; terms: TermsRecord };
}

/** After the commit, or on restart before the courier, meeting server and mesh. Each step may run again after a crash.
 * A listener failing does not skip the next step, nor leave an old grant to be tried again on every start. */
export async function finishGrant(deps: GrantDeps): Promise<void> {
  const kv = new KvRepo(deps.db);
  const rest = kv.get<Left>('company', 'joining');
  // Other companies' couriers also read this fence. Separate it from the grant so retrying a failed
  // withdrawal never repeats first run, renames the company or reapplies an old address.
  const failed = new Set<string>();
  for (const withdrawal of new Set([...(kv.get<string[]>('company', 'withdrawing') ?? []), rest?.company])) {
    if (!withdrawal) continue;
    try {
      deps.rejoined?.(withdrawal);
    } catch {
      failed.add(withdrawal);
      deps.log.warn('could not finish a step after joining', { step: 'leave' });
    }
  }
  if (failed.size) kv.set('company', 'withdrawing', [...failed], Date.now());
  else if (kv.get('company', 'withdrawing')) kv.delete('company', 'withdrawing');
  if (!rest) return;
  const numbers = deps.numbers();
  if (!numbers) throw new WorkforceError('unavailable', 'This device has no numbers yet.');
  const warn = (step: string) => deps.log.warn('could not finish a step after joining', { step });
  try { settleRows(deps.db, numbers, rest.rows, deps.log); } catch { warn('addresses'); }
  for (const removal of rest.removed) {
    try { await deps.company.state.takeRemoval(numbers, removal, { all: true }); } catch { warn('removal'); }
  }
  if (rest.accepted) {
    try { deps.terms?.(rest.accepted.ref, rest.accepted.terms); } catch { warn('terms'); }
  }
  let setup: JoinSetup | undefined;
  try { deps.named(rest.title, rest.name, rest.zone); } catch {
    warn('first run');
    const { company, title, name, zone } = rest;
    const namedHere = kv.get<JoinSetup>('company', 'joining')?.namedHere;
    setup = { company, title, ...(name ? { name } : {}), ...(zone ? { zone } : {}), ...(namedHere ? { namedHere } : {}) };
  }
  try { deps.company.changed(); } catch { warn('notice'); }
  // An unavailable settings file must not lose setup, or replay the grant and its listeners.
  deps.db.tx(() => {
    if (setup) kv.set('company', 'join-setup', setup, Date.now());
    else if (kv.has('company', 'join-setup')) kv.delete('company', 'join-setup');
    kv.delete('company', 'joining');
  });
}
