// What a CEO decides about a person or a device – whose a device is, a person's role, and the rights and manager they have as
// a member – as a kind of its own, apart from the entry or row it is stored in (second review of 18.12.2026). Each of the
// three is a line of its own, versioned by its own decisions only: a local one counts one more than the last one about the
// same thing (feed.ts `l`), so eight new names made elsewhere never outweigh a transfer, and no edit of rights or a manager
// ever changes a role. Keyed by what stays the same: the device's public key, the person's record id. The users, devices and
// people kinds carry everything else and keep these fields as they are here (numbers.ts, tables.ts).
// A CEO's row holds a CEO's rights: what they have as a member is noted beside it and is theirs again with that role.
// A device's state also says who gave it away and what they had left then (`from`, `keep`: ../keep-one.ts reads it).
// Of a newer word about a device that is not taken here (access.ts notTheirs) only its count is noted: the device was decided
// anew since, so an older gift is not undone (company/give.ts) and the next decision made here counts above it (pull.ts).
// Of a phone it names the pairing it is about (`pairing`): paired again under its key, whoever had it before is no word on it (5.1.8).
// Owns: the kind, its keys and these notes. Never: who may decide (company/rules.ts) or whose decision is taken (access.ts).

import type { RuntimeServices } from '../../../contracts.ts';
import { HUMAN_ID } from '../../../../shared/ids.ts';
import { cleanScopes } from '../../../../shared/model/from-row.ts';
import { CEO_SCOPES, NEW_PERSON_SCOPES, type PersonScopes } from '../../../../shared/model/people.ts';
import { listedDevices } from '../../../company/rules.ts';
import { json, type Db } from '../../../db/database.ts';
import { pairedLater, pairingOf, type Pairing } from '../../../numbers/pairing.ts';
import type { DeviceEntry, Numbers, UserEntry } from '../../../numbers/types.ts';
import { KvRepo } from '../../../store/kv.ts';
import { settleAllQuotes } from '../../../chat/kept-quotes.ts';
import { Feed } from '../feed.ts';
import type { Kind, State } from './kind.ts';

/** The kind's name, and the kv namespace of its notes. */
export const ASSIGNED = 'assigned';
const DEVICE = 'device:';
const PERSON = 'person:';
const RIGHTS = 'rights:';
const LEFT_OUT = 'left:';

export const deviceKey = (device: Pick<DeviceEntry, 'key' | 'ref' | 'n'>): string => DEVICE + (device.key || device.ref || device.n);
export const personKey = (ref: string): string => PERSON + ref;
export const rightsKey = (ref: string): string => RIGHTS + ref;
/** Whether this is the line of a person's rights and manager, which stays with CEO users' devices (access.ts). */
export const isRights = (key: string): boolean => key.startsWith(RIGHTS);

/** How a device came to whom it belongs: the record id of who gave it away, and the keys of the devices they had left then. */
export interface Gift { from?: string; keep?: string[] }
export const giftOf = (db: Db, key: string): Gift => new KvRepo(db).get<Gift>(ASSIGNED, key) ?? {};
/** Written before the change itself: the change is noted with it. */
export function noteGift(db: Db, key: string, gift: Gift, at: number): void {
  const kv = new KvRepo(db);
  if (gift.from || gift.keep) kv.set(ASSIGNED, key, gift, at); else kv.delete(ASSIGNED, key);
}

/** The logical time of the newest word about a device that was left out here, 0 without one; a time no count of decisions reaches is none. */
export const leftOut = (db: Db, key: string): number => new KvRepo(db).get<number>(ASSIGNED, LEFT_OUT + key) ?? 0;
export function noteLeftOut(db: Db, key: string, l: number, at: number): void {
  if (l > leftOut(db, key) && l < 2 ** 40) new KvRepo(db).set(ASSIGNED, LEFT_OUT + key, l, at);
}

/** When a CEO gave the device of this key to whom it belongs now, the same time on every device; undefined for one that never changed hands. */
export const givenAt = (db: Db, key: string): number | undefined =>
  giftOf(db, key).from === undefined ? undefined : new Feed(db, Date.now).get(ASSIGNED, key)?.at;

/** The keys of the devices a user is left with `without` these: a browser is none, one held here is (keep-one.ts counts it too). */
export const leftWith = (numbers: Numbers, user: number, without: ReadonlySet<number> = new Set()): string[] =>
  listedDevices(numbers).filter((device) => device.user === user && device.kind !== 'web' && !without.has(device.n)).map(deviceKey);

/** The device of a key here (a device without a public key goes by its row id). */
export function deviceOf(numbers: Numbers, key: string): DeviceEntry | undefined {
  if (!key.startsWith(DEVICE)) return undefined;
  const id = key.slice(DEVICE.length);
  return numbers.deviceByKey(id) ?? numbers.deviceByRef(id);
}
/** Whether this is the line of whose a device is, for a device not held here. */
export const missesDevice = (numbers: Numbers, key: string): boolean => key.startsWith(DEVICE) && !deviceOf(numbers, key);
/** The person of a key here; the first user is always a CEO, an agent has no role. */
function personOf(numbers: Numbers, key: string): UserEntry | undefined {
  const prefix = [PERSON, RIGHTS].find((one) => key.startsWith(one));
  const ref = prefix && key.slice(prefix.length);
  const user = ref && ref !== HUMAN_ID ? numbers.userOf(ref) : undefined;
  return user?.kind === 'human' ? user : undefined;
}

interface PersonRow { scopes: string; manager_id: string | null }
const personRow = (db: Db, ref: string) => db.get<PersonRow>('SELECT scopes, manager_id FROM people WHERE id = ?', [ref]);
const ofCeo = (row: PersonRow): boolean => json<State>(row.scopes, {}).role === 'ceo';

/** What a person may do and whom they report to as a member. */
export interface MemberRights { rights: PersonScopes; manager: string | null }
const stored = (row: PersonRow): MemberRights => ({ rights: cleanScopes(json(row.scopes, {})), manager: row.manager_id ?? null });
const noted = (db: Db, ref: string) => new KvRepo(db).get<MemberRights>(ASSIGNED, rightsKey(ref));
/** A member's are in their row, a CEO's in the note; without one (a CEO from the start) they are a new person's. */
export function memberRights(db: Db, ref: string): MemberRights | undefined {
  const row = personRow(db, ref);
  if (!row || !ofCeo(row)) return row && stored(row);
  return noted(db, ref) ?? { ...stored(row), rights: { ...NEW_PERSON_SCOPES } };
}
/** Written before a member becomes a CEO: from then on their row holds a CEO's rights. */
export function keepRights(db: Db, ref: string, at: number): void {
  const row = personRow(db, ref);
  if (row && !ofCeo(row)) new KvRepo(db).set(ASSIGNED, rightsKey(ref), stored(row), at);
}

export function assignedKind(s: RuntimeServices, numbers: Numbers): Kind {
  const feed = new Feed(s.db, () => s.clock.now());
  const read = (key: string): State | undefined => {
    const device = deviceOf(numbers, key);
    if (device) {
      const owner = numbers.user(device.user);
      const pairing = device.kind === 'phone' ? { pairing: pairingOf(device) } : {};
      return owner && { user: owner.ref, ...giftOf(s.db, key), ...pairing };
    }
    const user = personOf(numbers, key);
    if (!user) return undefined;
    if (!isRights(key)) return { role: user.role };
    const row = personRow(s.db, user.ref); // on CEO users' devices
    if (!row || (ofCeo(row) && !noted(s.db, user.ref))) return undefined; // a CEO from the start: nothing says what they have as a member
    const member = memberRights(s.db, user.ref);
    return member && { ...member };
  };

  const writeDevice = (key: string, state: State, at: number): void => {
    const owner = numbers.userOf(String(state.user));
    const device = deviceOf(numbers, key);
    if (!owner || !device) throw new Error('that device or its person is not here yet');
    const about = device.kind === 'phone' && state.pairing && typeof state.pairing === 'object' ? state.pairing as Pairing : undefined; // none: an app before 5.1.8
    if (about && pairedLater(device, about)) return; // about an earlier pairing: its version is noted, the person stays
    if (about && pairedLater(about, device)) throw new Error('that pairing of the phone is not here yet');
    const keep = Array.isArray(state.keep) ? state.keep.filter((item): item is string => typeof item === 'string') : undefined;
    noteGift(s.db, key, { ...(typeof state.from === 'string' ? { from: state.from } : {}), ...(keep ? { keep } : {}) }, at);
    if (device.user !== owner.n) numbers.put({ list: 'devices', entry: { ...device, user: owner.n } });
  };
  const setRow = (ref: string, scopes: PersonScopes & { role?: 'ceo' }, manager: string | null, at: number): void => {
    s.db.run('UPDATE people SET scopes = ?, manager_id = ?, updated_at = MAX(updated_at, ?) WHERE id = ?', [JSON.stringify(scopes), manager, at, ref]);
  };
  const writeRole = (user: UserEntry, role: 'ceo' | 'member', at: number): void => {
    const member = memberRights(s.db, user.ref);
    if (!member) { numbers.put({ list: 'users', entry: { ...user, role } }); return; } // no record here: the list alone
    if (role === 'member') { setRow(user.ref, member.rights, member.manager, at); return; }
    keepRights(s.db, user.ref, at);
    setRow(user.ref, { ...CEO_SCOPES, role }, null, at);
    settleAllQuotes(s);
  };
  const writeRights = (user: UserEntry, state: State, at: number): void => {
    const row = personRow(s.db, user.ref);
    if (!row && feed.get('people', user.ref)?.gone) return; // removed here: nothing to write, and asking again brings nothing
    if (!row) throw new Error('the record of that person is not here yet');
    const member: MemberRights = { rights: cleanScopes(state.rights), manager: typeof state.manager === 'string' ? state.manager : null };
    if (ofCeo(row)) new KvRepo(s.db).set(ASSIGNED, rightsKey(user.ref), member, at); else setRow(user.ref, member.rights, member.manager, at);
  };
  const writePerson = (key: string, state: State, at: number): void => {
    const user = personOf(numbers, key);
    if (!user) throw new Error('that person is not here yet');
    if (isRights(key)) writeRights(user, state, at); else writeRole(user, state.role === 'ceo' ? 'ceo' : 'member', at);
  };

  return {
    name: ASSIGNED,
    read,
    has: (key) => read(key) !== undefined,
    compared: ({ pairing: _pairing, ...rest }) => rest, // which pairing it is about is no decision
    keys: () => [
      ...numbers.devices({ withRemoved: true }).map(deviceKey),
      ...numbers.users().filter((user) => user.kind === 'human' && user.ref !== HUMAN_ID).flatMap((user) => [personKey(user.ref), rightsKey(user.ref)]),
    ],
    // Before this kind existed the decision was part of the entry's or row's own change. What is heard of just now is no decision.
    since: (key, heard) => {
      const device = deviceOf(numbers, key);
      const user = device ? undefined : personOf(numbers, key);
      const row = user && isRights(key) ? personRow(s.db, user.ref) : undefined;
      if (row && ofCeo(row) && !noted(s.db, user!.ref)) return undefined; // their row does not say what they have as a member
      const line = device ? (heard ? undefined : feed.get('devices', String(device.n)))
        : user && (feed.get('people', user.ref) ?? (heard ? undefined : feed.get('users', String(user.n))));
      return line && line.l > 0 ? { at: line.at, by: line.by } : undefined;
    },
    write: (key, state, ctx) => { if (key.startsWith(DEVICE)) writeDevice(key, state, ctx.at); else writePerson(key, state, ctx.at); },
    drop: () => {}, // none of them is ever deleted
    emit: (key) => { // a device's change the numbers island announced itself
      const user = personOf(numbers, key);
      if (!user) return;
      const person = s.people?.get(user.ref);
      if (person) s.bus.emit('person.upserted', person);
      s.bus.emit('numbers.changed', { list: 'users', n: user.n });
    },
    listen: (changed) => {
      const person = (ref: string) => {
        changed(ASSIGNED, personKey(ref));
        changed(ASSIGNED, rightsKey(ref));
      };
      const offs = [
        s.bus.on('person.upserted', ({ id }) => person(id)),
        s.bus.on('numbers.changed', ({ list, n }) => {
          const device = list === 'devices' ? numbers.device(n) : undefined;
          const user = list === 'users' ? numbers.user(n) : undefined;
          if (device) changed(ASSIGNED, deviceKey(device));
          else if (user?.kind === 'human') person(user.ref);
        }),
      ];
      return () => { for (const off of offs) off(); };
    },
  };
}
