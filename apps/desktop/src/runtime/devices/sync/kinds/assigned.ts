// What a CEO decides about a person or a device – whose a device is, and a person's role with the rights and manager that
// go with it – as a kind of its own, apart from the entry or row it is stored in (second review of 18.12.2026). Each is
// versioned by its own decisions only: a local one counts one more than the last one about the same thing (feed.ts `l`), so
// eight new names made elsewhere never outweigh a transfer or a role that was taken back. Keyed by what stays the same: the
// device's public key, the person's record id. The users, devices and people kinds carry everything else and keep these
// fields as they are here (numbers.ts, tables.ts).
// A device's state also says who gave it away and what they had left then (`from`, `keep`: ../keep-one.ts reads it).
// Owns: the kind, its keys and that note. Never: who may decide (company/rules.ts) or whose decision is taken (access.ts).

import type { RuntimeServices } from '../../../contracts.ts';
import { HUMAN_ID } from '../../../../shared/ids.ts';
import { CEO_SCOPES } from '../../../../shared/model/people.ts';
import { json, type Db } from '../../../db/database.ts';
import type { DeviceEntry, Numbers, UserEntry } from '../../../numbers/types.ts';
import { KvRepo } from '../../../store/kv.ts';
import { Feed, hashOf } from '../feed.ts';
import type { Kind, State } from './kind.ts';

/** The kind's name, and the kv namespace of the devices' notes. */
export const ASSIGNED = 'assigned';
const DEVICE = 'device:';
const PERSON = 'person:';

export const deviceKey = (device: Pick<DeviceEntry, 'key' | 'ref' | 'n'>): string => DEVICE + (device.key || device.ref || device.n);
export const personKey = (ref: string): string => PERSON + ref;

/** How a device came to whom it belongs: the record id of who gave it away, and the keys of the devices they had left then. */
export interface Gift { from?: string; keep?: string[] }
export const giftOf = (db: Db, key: string): Gift => new KvRepo(db).get<Gift>(ASSIGNED, key) ?? {};
/** Written before the change itself: the change is noted with it. */
export function noteGift(db: Db, key: string, gift: Gift, at: number): void {
  const kv = new KvRepo(db);
  if (gift.from || gift.keep) kv.set(ASSIGNED, key, gift, at); else kv.delete(ASSIGNED, key);
}

/** The keys of the devices a user is left with `without` these; a browser is none. */
export const leftWith = (numbers: Numbers, user: number, without: ReadonlySet<number> = new Set()): string[] =>
  numbers.devices().filter((device) => device.user === user && device.kind !== 'web' && !without.has(device.n)).map(deviceKey);

/** The device of a key here (a device without a public key goes by its row id). */
function deviceOf(numbers: Numbers, key: string): DeviceEntry | undefined {
  if (!key.startsWith(DEVICE)) return undefined;
  const id = key.slice(DEVICE.length);
  return numbers.deviceByKey(id) ?? numbers.deviceByRef(id);
}
/** The person of a key here; the first user is always a CEO, an agent has no role. */
function personOf(numbers: Numbers, key: string): UserEntry | undefined {
  const user = key.startsWith(PERSON) && key !== personKey(HUMAN_ID) ? numbers.userOf(key.slice(PERSON.length)) : undefined;
  return user?.kind === 'human' ? user : undefined;
}

interface PersonRow { scopes: string; manager_id: string | null }
const personRow = (db: Db, ref: string) => db.get<PersonRow>('SELECT scopes, manager_id FROM people WHERE id = ?', [ref]);

/** A person's state for a member's device: the role alone, half a step older, so the whole one replaces it once that device is a CEO's. */
export const roleOnly = (state: State, l: number): { s: State; l: number } => ('role' in state ? { s: { role: state.role }, l: l - 0.5 } : { s: state, l });

export function assignedKind(s: RuntimeServices, numbers: Numbers): Kind {
  const feed = new Feed(s.db, () => s.clock.now());
  const read = (key: string): State | undefined => {
    const device = deviceOf(numbers, key);
    if (device) {
      const owner = numbers.user(device.user);
      return owner && { user: owner.ref, ...giftOf(s.db, key) };
    }
    const user = personOf(numbers, key);
    if (!user) return undefined;
    const row = personRow(s.db, user.ref);
    if (!row) return { role: user.role }; // their record is on a CEO's devices
    const { role: _role, ...rights } = json<State>(row.scopes, {});
    return { role: user.role, rights, manager: row.manager_id ?? null };
  };

  const writeDevice = (key: string, state: State, at: number): void => {
    const owner = numbers.userOf(String(state.user));
    const device = deviceOf(numbers, key);
    if (!owner || !device) throw new Error('that device or its person is not here yet');
    const keep = Array.isArray(state.keep) ? state.keep.filter((item): item is string => typeof item === 'string') : undefined;
    noteGift(s.db, key, { ...(typeof state.from === 'string' ? { from: state.from } : {}), ...(keep ? { keep } : {}) }, at);
    if (device.user !== owner.n) numbers.put({ list: 'devices', entry: { ...device, user: owner.n } });
  };
  const writePerson = (key: string, state: State, at: number): void => {
    const user = personOf(numbers, key);
    if (!user) throw new Error('that person is not here yet');
    const role = state.role === 'ceo' ? 'ceo' : 'member';
    const row = personRow(s.db, user.ref);
    if (!row) { numbers.put({ list: 'users', entry: { ...user, role } }); return; }
    const { role: _role, ...here } = json<State>(row.scopes, {});
    const rights = role === 'ceo' ? { ...CEO_SCOPES, role } : (state.rights as State | undefined) ?? here;
    const manager = role === 'ceo' || typeof state.manager !== 'string' ? null : state.manager;
    s.db.run('UPDATE people SET scopes = ?, manager_id = ?, updated_at = MAX(updated_at, ?) WHERE id = ?', [JSON.stringify(rights), manager, at, user.ref]);
  };

  return {
    name: ASSIGNED,
    read,
    has: (key) => read(key) !== undefined,
    keys: () => [
      ...numbers.devices({ withRemoved: true }).map(deviceKey),
      ...numbers.users().filter((user) => user.kind === 'human' && user.ref !== HUMAN_ID).map((user) => personKey(user.ref)),
    ],
    // Before this kind existed the decision was part of the entry's or row's own change. What is heard of just now is no decision.
    since: (key, heard) => {
      const device = deviceOf(numbers, key);
      const user = device ? undefined : personOf(numbers, key);
      const line = device ? (heard ? undefined : feed.get('devices', String(device.n)))
        : user && (feed.get('people', user.ref) ?? (heard ? undefined : feed.get('users', String(user.n))));
      return line && line.l > 0 ? { at: line.at, by: line.by } : undefined;
    },
    write: (key, state, ctx) => { if (key.startsWith(DEVICE)) writeDevice(key, state, ctx.at); else writePerson(key, state, ctx.at); },
    drop: () => {}, // neither is ever deleted
    emit: (key) => { // a device's change the numbers island announced itself
      const user = personOf(numbers, key);
      if (!user) return;
      const person = s.people?.get(user.ref);
      if (person) s.bus.emit('person.upserted', person);
      s.bus.emit('numbers.changed', { list: 'users', n: user.n });
    },
    listen: (changed) => {
      const person = (ref: string) => {
        const key = personKey(ref);
        const line = feed.get(ASSIGNED, key);
        const state = line && read(key);
        // Their record arrived where only the role was known: the same decision, now whole.
        if (line && state?.rights && line.h === hashOf({ role: state.role })) feed.put(ASSIGNED, key, { ...line, h: hashOf(state) });
        else changed(ASSIGNED, key);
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
