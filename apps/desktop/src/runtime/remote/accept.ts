// What Accept does on the device that holds a pairing request (identity-sync §3.4 step 4, P5 30.11.2026), once the new
// device collects the answer: the person (an existing user, or a new person made now – people.save gives the user number,
// runtime/numbers), the device row with the relation it has here (company/rules.ts relationOf; identity-sync P8: a phone
// gets no token – its link and row name it), the device number (the numbers island numbers every stored row), its certificate signed with the
// company key, its list row signed with this device's key, and the grant: the company key and name, the certificate and
// row, the new device's numbers, the users and devices lists (with addresses and link ids), the removals and, for a PC,
// its person's acceptance of the terms and, when that is this device's own person, their time zone – sealed by
// remote/requests.ts under the session key. The authority rule ran before (requests.ts decide). A grant the new device could
// not take is refused before anything is stored (refuseTooLong): a device is never in the lists without its answer.
// The device's number goes to the user Accept named (addPc / addPhone carry it to the numbers door): on a member's device a
// new member's device is a colleague's, whose row names no person – it is never taken for this device's own.
// Owns: that one step. Never: runs without a person's Accept, hands a grant to a device it did not store, or one whose
// listed user is not the one Accept named.

import type { Db } from '../db/database.ts';
import type { Logger } from '../contracts.ts';
import type { NewPerson } from '../../shared/model/remote.ts';
import type { TermsRecord } from '../../shared/model/terms.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { newId } from '../../shared/ids.ts';
import { GRANT_MAX, sealedLength, type Cert, type Removal, type RowDevice, type RowUser, type SignedRow } from '../../shared/company/index.ts';
import { shownLabel } from '../../shared/text/device-label.ts';
import type { Company } from '../company/index.ts';
import { relationOf } from '../company/index.ts';
import { rowDeviceOf, rowUserOf } from '../company/rows.ts';
import { DevicesRepo } from '../devices/repo.ts';
import { peerInfoOf, type PeerInfo } from '../devices/pair-proof.ts';
import type { DeviceEntry, Numbers } from '../numbers/types.ts';
import { keepHand } from './by-hand.ts';
import type { Accepted } from './requests.ts';
import { fitGrant } from './typed-grant.ts';

export interface AcceptDeps {
  db: Db;
  log: Logger;
  company: Pick<Company, 'keys' | 'certFor' | 'sign' | 'state' | 'confirmed' | 'letIn'>;
  numbers(): Numbers | undefined;
  /** Stores a PC with its key and dials it when it dials (devices/mesh.ts add); numbered as `user`'s device. */
  addPc(info: PeerInfo, row: { personId?: string; joinedAs?: 'employee' | 'colleague'; user: number }): void;
  /** Stores a phone with its key (pwa/service.ts pairPhone): mine, or that person's; numbered as `user`'s device; `after`: when it left before; dated later than that. */
  addPhone?(input: { id: string; name: string; publicKey: string; personId?: string; user: number; replace?: boolean; after?: number }): { deviceId: string; /** the earlier rows it takes the place of */ old?: string[] };
  /** Ends these rows for the whole company; after the grant, whose length was measured with them (refuseTooLong). */
  endPhones?(ids: string[]): void;
  /** Makes the person Accept named (people.save) and returns their id. */
  createPerson?(person: NewPerson): string;
  /** An employee's PC was accepted here: their person is in. */
  joinedPc?(personId: string, device: { id: string; name: string }): void;
  /** The company's name as it shows (its profile). */
  companyName(): string;
  /** The device is in: one notice for the person (which device, as whose). */
  linked?(note: { title: string; body: string }): void;
  /** What is known here of that person's acceptance of the terms: a PC of theirs that joins does not ask again (2.1.118). */
  terms?(ref: string): TermsRecord | undefined;
  /** My person's time zone, for a further PC of theirs (devices/join-zone.ts). */
  timezone?(): string | undefined;
}

// Only Keep or a confirmation can settle an existing row on hold. Check again at delivery:
// a reply may be requested again after the original Accept, without storing another row.
function refuseHeld(numbers: Numbers, entry: DeviceEntry | undefined): void {
  if (entry && entry.removedAt === undefined && numbers.held?.(entry)) throw new WorkforceError('forbidden', 'This device is on hold. Check it in Settings › Devices.');
}

/** Accept: the new device stored here, numbered and certified; returns the grant for it. */
export async function acceptDevice(deps: AcceptDeps, accepted: Accepted): Promise<Record<string, unknown>> {
  await deps.company.keys.ready(); // 5.1.7: a stored key the keychain was slow to open is loaded again first
  if (accepted.wanted?.() === false) throw new WorkforceError('conflict', 'This request ended before the device could be added. Ask again.');
  const numbers = deps.numbers();
  const self = numbers?.self();
  const key = deps.company.keys.grant();
  if (!numbers || !self || !key) throw new WorkforceError('unavailable', 'This device has no company key or numbers yet – accept on another device of the company.');
  const { info } = accepted;
  const listed = numbers.deviceByKey(info.pub);
  const removal = deps.company.state.removals().find((one) => one.key === info.pub);
  refuseGone(info.kind, listed, removal);
  // The holder's own window can pair the same person's phone anew. It replaces the old row, never resumes it.
  const freshPhone = accepted.localPhone && accepted.byHand && info.kind === 'phone' && listed?.kind === 'phone'
    && listed.user === accepted.user && listed.ref && listed.ref !== info.id && !numbers.deviceByRef(info.id);
  if (!freshPhone) refuseHeld(numbers, listed);
  const left = Math.max(removal?.at ?? 0, listed?.removedAt ?? 0); // a phone's new pairing is dated later, so that it brings the phone back on every PC (company/rules.ts bringsBack)
  // a device that joins again takes its old place, and only as the person Accept named; a phone that left has none any more
  if (listed && listed.removedAt === undefined && listed.user !== accepted.user) throw new WorkforceError('conflict', 'This device already belongs to someone else in the company. Ask again under that name.');
  refuseTakenPlace(deps, numbers, accepted);
  refuseTooLong(deps, numbers, key, accepted); // no await from here to the stored row: the lists stay as measured
  let user = accepted.user;
  if (user === undefined) {
    if (!accepted.newPerson || !deps.createPerson) throw new WorkforceError('bad_request', 'Name the person this device belongs to.');
    const personId = deps.createPerson(accepted.newPerson);
    user = numbers.userOf(personId)?.n;
    if (user === undefined) throw new WorkforceError('unavailable', 'The new person got no number here.');
  }
  const owner = numbers.user(user);
  if (!owner || owner.status === 'removed') throw new WorkforceError('not_found', 'That person is not in the company any more.');
  const relation = relationOf(numbers, self.user, user);
  let ref = info.id;
  let phone: { deviceId: string } | undefined;
  let old: string[] = [];
  if (info.kind === 'pc') deps.addPc(peerInfoOf(info), { ...relation, user });
  else {
    if (!deps.addPhone) throw new WorkforceError('unavailable', 'Phones cannot be added on this device.');
    const added = deps.addPhone({ id: info.id, name: info.name, publicKey: info.pub, user, ...(relation.personId ? { personId: relation.personId } : {}), ...(accepted.replace ? { replace: true } : {}), ...(left ? { after: left } : {}) });
    phone = { deviceId: added.deviceId };
    old = added.old ?? [];
    ref = added.deviceId;
  }
  const entry = numbers.deviceByKey(info.pub); // the certificate names the stored user: only ever the one Accept named
  if (!entry || entry.removedAt !== undefined || entry.user !== user) throw new WorkforceError('conflict', 'This device is stored here under someone else. Remove it in Settings › Devices, then ask again.');
  const byHand = accepted.byHand === true && user === self.user;
  if (byHand || !listed) keepHand(deps.db, entry, byHand); // listed: the same device joins again with its key, an earlier proof stays
  deps.company.letIn(info.pub); // whoever said yes here: the others hear from this device that it let the new one in (company/heard.ts)
  if (info.kind === 'pc' && relation.personId) deps.joinedPc?.(relation.personId, { id: info.id, name: info.name }); // a phone's pairing marks it itself (pwa/service.ts)
  const grant = grantFor(deps, info.pub, ref);
  if (old.length) deps.endPhones?.(old);
  deps.linked?.({
    title: `${info.name} is now in the company`,
    body: `${info.name} joined as ${owner.name}'s ${info.kind === 'pc' ? 'device' : 'phone'} (device ${(grant.me as { device: number }).device}). Remove it in Settings › Devices.`,
  });
  return { ...grant, ...(phone ? { phone } : {}) };
}

/** A device that left or was taken out does not come back with its key – except a phone, which gets a new row per pairing (numbers/pairing.ts). */
function refuseGone(kind: Accepted['info']['kind'], listed: DeviceEntry | undefined, removal: Removal | undefined): void {
  if (kind !== 'pc' && (!listed || listed.kind === 'phone')) return;
  if (listed ? listed.removedAt !== undefined : removal !== undefined) throw new WorkforceError('forbidden', 'This device was removed from the company; a removed device does not come back with the same key.');
}

/**
 * Before anything is written (a new person too): the id a device brings is its own word. A stored row keeps its number and
 * user, so a removed device's id never comes back, and one in use only with its own key, kind and person.
 */
function refuseTakenPlace(deps: Pick<AcceptDeps, 'db'>, numbers: Numbers, { info, user }: Accepted): void {
  const place = numbers.deviceByRef(info.id);
  if (place?.removedAt !== undefined) throw new WorkforceError('forbidden', 'This device was removed from the company; its place is not given again.');
  if (place && place.user !== user) throw new WorkforceError('conflict', 'This device already belongs to someone else in the company. Ask again under that name.');
  for (const row of new DevicesRepo(deps.db).list()) { // a phone's new pairing under the same key ends its earlier one (pwa/service.ts)
    const taken = row.id === info.id ? row.kind !== info.kind || row.publicKey !== info.pub : row.publicKey === info.pub && !(row.kind === 'phone' && info.kind === 'phone');
    if (taken) throw new WorkforceError('conflict', 'Another device here already uses this id or key. Remove that device first.');
  }
}

const BIG = 999_999_999; // the longest number a row takes (shared/company/proofs.ts)
const LATE = 9_999_999_999_999; // 13 digits, as every time until 2286
const SIG = '_'.repeat(86);

/**
 * Before anything is written: the grant as it will be, with the longest value wherever only storing gives the real one (the
 * numbers, a new person's id) and blanks for the signatures. It may come out a little longer than the real one, never shorter.
 */
function refuseTooLong(deps: GrantDeps, numbers: Numbers, companyKey: CompanyKey, { info, user, newPerson, room = GRANT_MAX, short }: Accepted): void {
  const known = user === undefined ? undefined : numbers.user(user);
  const owner: RowUser = known ? rowUserOf(known)
    : { n: BIG, kind: 'human', name: (newPerson?.name ?? '').slice(0, 80), role: 'member', ref: newId('per', LATE), manager: BIG, addedAt: LATE };
  const device: RowDevice = {
    n: BIG, user: owner.n, kind: info.kind === 'pc' ? 'pc' : 'phone', name: info.name.slice(0, 60) || 'Device', key: info.pub, ref: info.id,
    addedAt: LATE, addedBy: BIG, commOnly: true,
  };
  const { users, devices, removed } = listsOf(deps, numbers);
  const made = {
    ...grantOf(deps, companyKey, {
      cert: { company: info.pub, device: BIG, user: owner.n, key: info.pub, sig: SIG }, // every key is as long as another
      row: { device, user: owner, by: info.pub, sig: SIG },
      me: { user: owner.n, device: BIG },
    }, {
      users: known ? users : [...users, owner],
      devices: [...devices.filter((row) => row.key !== info.pub), { ...device, ...(info.kind === 'pc' && info.addresses.length ? { addresses: info.addresses.slice(0, 8) } : {}) }],
      removed,
    }),
    ...(info.kind === 'pc' ? termsFor(deps, known?.ref) : { phone: { deviceId: info.id } }),
  };
  const length = sealedLength(short ? fitGrant(made, room) : made);
  if (length <= room) return;
  const name = shownLabel(info.name) || 'this device';
  throw new WorkforceError('unavailable', short || length > GRANT_MAX
    ? `The company's lists of people and devices are too long to send to ${name}.`
    : `The answer for ${name} is too long for its version of Autark. Update Autark on it, then ask again.`);
}

type GrantDeps = Pick<AcceptDeps, 'db' | 'company' | 'numbers' | 'companyName' | 'terms' | 'timezone'>;
type CompanyKey = NonNullable<ReturnType<Company['keys']['grant']>>;
interface Lists { users: RowUser[]; devices: Array<RowDevice & { addresses?: string[] }>; removed: Removal[] }

/** Its person's acceptance of the terms, for a PC's grant; a phone asks by call (rpc/handlers/terms.ts). */
function termsFor(deps: GrantDeps, ref: string | undefined): { terms?: TermsRecord } {
  const terms = ref === undefined ? undefined : deps.terms?.(ref);
  return terms ? { terms } : {};
}

/** The one shape of a grant: the real one (grantFor) and the one measured before (refuseTooLong). */
function grantOf(deps: GrantDeps, companyKey: CompanyKey, own: { cert: Cert; row: SignedRow; me: { user: number; device: number } }, lists: Lists): Record<string, unknown> {
  const zone = own.row.device.kind === 'pc' && own.me.user === deps.numbers()?.self()?.user ? deps.timezone?.() : undefined; // my own person's PC only
  return { v: 1, company: { key: companyKey, name: deps.companyName().slice(0, 80) }, ...own, ...lists, ...(zone ? { timezone: zone } : {}) };
}

function listsOf(deps: GrantDeps, numbers: Numbers): Lists {
  const repo = new DevicesRepo(deps.db);
  const refOf = (pub: string) => repo.list().find((record) => record.publicKey === pub)?.id;
  return {
    users: numbers.users().map(rowUserOf),
    devices: numbers.devices().flatMap((device) => {
      const id = device.ref ?? refOf(device.key);
      const record = id ? repo.get(id) : undefined;
      return id && device.key ? [{ ...rowDeviceOf(device, id), ...(record?.kind === 'pc' && record.addresses.length ? { addresses: record.addresses.slice(0, 8) } : {}) }] : [];
    }),
    removed: deps.company.state.said().map((removal) => deps.company.confirmed(removal)),
  };
}

/**
 * The grant for the listed device with key `key` and row id `ref`: the company
 * key and name, its certificate and row, its numbers, the lists and the removals. Also what a phone paired before P5
 * gets when it re-enrols at its first link (devices/rendezvous/phone.ts {t:'enrol'}).
 */
export function grantFor(deps: GrantDeps, key: string, ref: string): Record<string, unknown> {
  const numbers = deps.numbers();
  const companyKey = deps.company.keys.grant();
  const entry = numbers?.deviceByKey(key);
  const owner = entry ? numbers!.user(entry.user) : undefined;
  if (!numbers || !companyKey || !entry || entry.removedAt !== undefined || !owner) throw new WorkforceError('unavailable', 'This device has no number or company key here yet.');
  refuseHeld(numbers, entry);
  return { ...grantOf(deps, companyKey, {
    cert: deps.company.certFor(entry.n, entry.user, key),
    row: deps.company.sign({ device: rowDeviceOf(entry, ref), user: rowUserOf(owner) }),
    me: { user: entry.user, device: entry.n },
  }, listsOf(deps, numbers)), ...(entry.kind === 'pc' ? termsFor(deps, owner.ref) : {}) };
}
