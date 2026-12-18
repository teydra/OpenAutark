// Giving devices to another person of the company (18.12.2026): a device set up under the wrong person goes to the right one –
// the chosen devices of one user to another active person, who can become a CEO in the same step, and the user who is left
// can get their own name (a company whose first device was set up by someone else shows that person's). `giveBack` is the
// reverse, read from the audit line the gift left.
// Asked of a device of a CEO only; it stays one – a step after which it would not be is refused. Everything is one
// transaction: the entries go through the numbers door and the people service, whose stamps (devices/sync) are written in it
// too, so the change travels to the other devices whole or never happened.
// numbers.join is another thing (it moves every device of a user); a database restored after a gift has travelled undoes it
// for nobody – giveBack does.
// Owns: the checks, the order and the audit line of a gift and its reverse. Never: who may call it (rpc/handlers/devices.ts),
// links (devices/phones rescope), or what a CEO may do (rules.ts).

import type { DeviceGift, DeviceGiveInput } from '../../shared/api/methods-devices.ts';
import { WorkforceError, type ErrorCode } from '../../shared/errors.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import type { PersonAudit, PersonScopes } from '../../shared/model/people.ts';
import type { Bus } from '../bus.ts';
import type { Clock } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import type { DeviceEntry, Numbers, UserEntry } from '../numbers/types.ts';
import { cleanName } from '../org/validate.ts';
import type { PeopleService } from '../people/service.ts';
import { isCeo } from './rules.ts';

export interface GiveDeps { db: Db; clock: Clock; bus: Pick<Bus, 'emit'>; numbers: Numbers; people: PeopleService }

/** What the audit line of a gift keeps, on the person who got the devices: all giveBack needs. */
interface Gift {
  devices: string[];
  /** The record id of the user who had them. */
  from: string;
  /** The name the user who is left got, and the one before. */
  name?: { was: string; now: string };
  /** The person became a CEO with it: what they were before. */
  before?: { managerId: string | null; scopes: PersonScopes };
}

const refuse = (code: ErrorCode, message: string): never => { throw new WorkforceError(code, message); };
/** people.save without its own line: the gift writes the one line. */
const ONE_LINE = { audit: false } as const;

/** This device and its user, who must be a CEO. */
function leader(numbers: Numbers): { device: number; user: UserEntry } {
  const self = numbers.self();
  const user = self && numbers.user(self.user);
  if (!self || !isCeo(user)) return refuse('forbidden', 'Only a device of a CEO changes this.');
  return { device: self.device, user: user! };
}

/** An active person of the company with a number. */
function activeUser(deps: GiveDeps, id: string): UserEntry {
  const person = deps.people.get(id);
  const user = deps.numbers.userOf(id);
  if (!person || !user || user.kind !== 'human') return refuse('not_found', 'Person not found.');
  if (person.status !== 'active' || user.status !== 'active') return refuse('conflict', `${person.name} is not active in this company.`);
  return user;
}

const moveTo = (numbers: Numbers, device: DeviceEntry, user: number) => numbers.put({ list: 'devices', entry: { ...numbers.device(device.n)!, user } });

/** The user's name where it is kept: the first user's in the list (their profile is on their own device), a person's in their row. */
function rename(deps: GiveDeps, user: UserEntry, name: string): void {
  if (user.ref === HUMAN_ID) deps.numbers.put({ list: 'users', entry: { ...deps.numbers.user(user.n)!, name } });
  else deps.people.save({ id: user.ref, name }, HUMAN_ID, ONE_LINE);
}

/** All of `steps` or nothing; this device is a CEO's after it. The people service has told clients of a person before the end: after a failure they hear the row as it is. */
function whole(deps: GiveDeps, persons: string[], steps: () => void): void {
  try {
    deps.db.tx(() => {
      steps();
      const self = deps.numbers.self();
      if (!self || !isCeo(deps.numbers.user(self.user))) refuse('conflict', 'This device would no longer be a CEO\'s.');
    });
  } catch (error) {
    for (const id of persons) {
      const person = deps.people.get(id);
      if (person) try { deps.bus.emit('person.upserted', person); } catch { /* the failure itself is what counts */ }
    }
    throw error;
  }
}

const record = (deps: GiveDeps, to: string, action: PersonAudit['action'], gift: Gift) =>
  deps.people.repo.audit(to, deps.clock.now(), HUMAN_ID, action, { ...gift });

/** Gives the devices (their row ids) of one user to the person `to`; returns the row ids of every device whose line changed. */
export function give(deps: GiveDeps, input: DeviceGiveInput): string[] {
  const { numbers, people } = deps;
  const me = leader(numbers);
  const chosen = [...new Set(input.devices)].map((ref): DeviceEntry => {
    const device = numbers.deviceByRef(ref) ?? refuse('not_found', 'This device is not in the devices list.');
    return device.removedAt === undefined ? device : refuse('conflict', `${device.name} was removed from the company.`);
  });
  if (!chosen.length) refuse('bad_request', 'Choose a device.');
  const left = numbers.user(chosen[0]!.user) ?? refuse('not_found', 'Person not found.');
  if (chosen.some((device) => device.user !== left.n)) refuse('bad_request', 'Choose devices of one person.');
  const to = activeUser(deps, input.to);
  if (to.n === left.n) refuse('conflict', `${chosen[0]!.name} belongs to ${to.name} already.`);
  const moved = new Set(chosen.map((device) => device.n));
  if (!numbers.devices().some((device) => device.user === left.n && !moved.has(device.n))) refuse('conflict', `${left.name} would have no device left.`);
  const becomes = input.ceo === true && to.role !== 'ceo';
  const selfMoves = moved.has(me.device);
  if (selfMoves && to.role !== 'ceo' && !becomes) refuse('conflict', `This device would no longer be a CEO's. Make ${to.name} a CEO in the same step.`);
  const name = input.name === undefined ? undefined : cleanName(input.name);
  if (name !== undefined && left.ref === HUMAN_ID && me.user.n === left.n && !selfMoves) refuse('bad_request', 'This device stays with that person: their name is the one in the profile.');

  const person = people.require(to.ref);
  whole(deps, [to.ref, left.ref], () => {
    if (becomes) people.save({ id: to.ref, role: 'ceo' }, HUMAN_ID, ONE_LINE); // first: this device is a CEO's at every moment
    for (const device of chosen) moveTo(numbers, device, to.n);
    if (name !== undefined) rename(deps, left, name); // last: the first user's name is the profile's while this device is theirs
    record(deps, to.ref, 'devices_given', {
      devices: chosen.map((device) => device.ref!), from: left.ref,
      ...(name !== undefined ? { name: { was: left.name, now: name } } : {}),
      ...(becomes ? { before: { managerId: person.managerId ?? null, scopes: person.scopes } } : {}),
    });
  });
  return refsOf(numbers, left.n, to.n);
}

/** The last gift this device was in, while it can go back: none given back since, its devices still with that person. */
function lastGift(deps: GiveDeps, ref: string): { gift: Gift; at: number; from: UserEntry; to: UserEntry; devices: DeviceEntry[] } {
  const { numbers, people } = deps;
  leader(numbers);
  const line = people.repo.auditWith(['devices_given', 'devices_returned']).find((entry) => (entry.details as unknown as Gift).devices?.includes(ref));
  if (line?.action !== 'devices_given') return refuse('not_found', 'This device was not given to anyone.');
  const gift = line.details as unknown as Gift;
  const to = numbers.userOf(line.personId) ?? refuse('not_found', 'Person not found.');
  const devices = gift.devices.map((id) => numbers.deviceByRef(id));
  if (!devices.every((device) => device && device.removedAt === undefined && device.user === to.n)) refuse('conflict', 'The devices given together are no longer all with that person.');
  return { gift, at: line.at, from: activeUser(deps, gift.from), to, devices: devices as DeviceEntry[] };
}

/** What giveBack would do for this device; empty when there is nothing to give back. */
export function givenWith(deps: GiveDeps, ref: string): DeviceGift {
  try {
    const { at, from, devices, gift } = lastGift(deps, ref);
    return { back: { to: from.name, at, devices: devices.map((device) => device.name), ...(gift.before ? { member: true } : {}) } };
  } catch (error) {
    if (error instanceof WorkforceError) return {};
    throw error;
  }
}

/** The reverse of the last gift this device was in: the devices, the name and the role it changed, as they were. */
export function giveBack(deps: GiveDeps, ref: string): string[] {
  const { numbers, people } = deps;
  const { gift, from, to, devices } = lastGift(deps, ref);
  whole(deps, [to.ref, from.ref], () => {
    if (gift.name && numbers.user(from.n)?.name === gift.name.now) rename(deps, from, gift.name.was); // a name changed since stays
    for (const device of devices) moveTo(numbers, device, from.n);
    if (gift.before && numbers.user(to.n)?.role === 'ceo') memberAgain(deps, to.ref, gift.before);
    record(deps, to.ref, 'devices_returned', { devices: gift.devices, from: gift.from });
  });
  return refsOf(numbers, from.n, to.n);
}

/** The role and rights from before the gift; a space or manager that is gone since is left out, never widened. */
function memberAgain(deps: GiveDeps, id: string, before: NonNullable<Gift['before']>): void {
  const spaces = new Set(deps.db.all<{ id: string }>('SELECT id FROM spaces WHERE archived_at IS NULL').map((row) => row.id));
  const scopes: PersonScopes = { ...before.scopes, spaces: before.scopes.spaces === 'all' ? 'all' : before.scopes.spaces.filter((space) => spaces.has(space)) };
  const save = (managerId: string | null) => deps.people.save({ id, role: 'member', managerId, scopes }, HUMAN_ID, ONE_LINE);
  try { save(before.managerId); } catch (error) {
    if (before.managerId === null || !(error instanceof WorkforceError)) throw error;
    save(null);
  }
}

const refsOf = (numbers: Numbers, ...users: number[]): string[] => numbers.devices().flatMap((device) => (device.ref && users.includes(device.user) ? [device.ref] : []));
