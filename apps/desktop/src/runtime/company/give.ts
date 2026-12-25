// Giving devices to another person of the company (18.12.2026): a device set up under the wrong person goes to the right one –
// the chosen devices of one user to another active person, who can become a CEO in the same step, and the user who is left
// can get their own name (a company whose first device was set up by someone else shows that person's). `giveBack` is the
// reverse, read from the audit line the gift left.
// An invited person has joined with the device they get (19.12.2026); someone whose access was removed gets none.
// Another CEO who has a device gets none this way and loses none (rules.ts mayMove): they add their own, and their own PC
// gives one away. A gift that made someone a CEO still goes back, as the role goes with it.
// Asked of a device of a CEO only; it stays one – a step after which it would not be is refused. Everything is one
// transaction: the entries go through the numbers door and the people service, whose stamps (devices/sync) are written in it
// too, so the change travels to the other devices whole or never happened.
// numbers.join is another thing (it moves every device of a user); a database restored after a gift has travelled undoes it
// for nobody – giveBack does. Each gift notes who gave the device and what they had left then
// (devices/sync/kinds/assigned.ts), so gifts made apart on two PCs leave nobody without a device
// (devices/sync/keep-one.ts).
// Owns: the checks, the order and the audit line of a gift and its reverse. Never: who may call it (rpc/handlers/devices.ts),
// links (devices/phones rescope), or what a CEO may do (rules.ts).

import type { DeviceGift, DeviceGiveInput } from '../../shared/api/methods-devices.ts';
import { WorkforceError, type ErrorCode } from '../../shared/errors.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import type { PersonAudit } from '../../shared/model/people.ts';
import type { Bus } from '../bus.ts';
import type { Clock } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { Feed } from '../devices/sync/feed.ts';
import { ASSIGNED, deviceKey, leftOut, leftWith, noteGift, personKey } from '../devices/sync/kinds/assigned.ts';
import type { DeviceEntry, Numbers, UserEntry } from '../numbers/types.ts';
import { cleanName } from '../org/validate.ts';
import type { PeopleService } from '../people/service.ts';
import { addTheirOwn, isCeo, listedDevices, mayMove } from './rules.ts';

export interface GiveDeps { db: Db; clock: Clock; bus: Pick<Bus, 'emit'>; numbers: Numbers; people: PeopleService }

/** What the audit line of a gift keeps, on the person who got the devices: all giveBack needs. */
interface Gift {
  devices: string[];
  /** The record id of the user who had them. */
  from: string;
  /** The name the user who is left got, and the one before. */
  name?: { was: string; now: string };
  /** The person became a CEO with it. */
  ceo?: true;
  /** The person was only invited before it and joined with it. */
  joined?: true;
  /** The person had no device before it: the reverse may leave them without one again. */
  alone?: true;
  /** The versions (devices/sync/feed.ts) the gift left its devices and the person in: another one now is a later decision, made here or elsewhere. */
  left?: { devices: string[]; person: string };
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

/** A person of the company with a number, whose access was not removed. */
function presentUser(deps: GiveDeps, id: string): UserEntry {
  const person = deps.people.get(id);
  const user = deps.numbers.userOf(id);
  if (!person || !user || user.kind !== 'human') return refuse('not_found', 'Person not found.');
  if (person.status === 'revoked' || user.status !== 'active') return refuse('conflict', `${person.name} is not active in this company.`);
  return user;
}

/** Whether the user has a device to work with `without` these: neither a browser nor one held here is one. */
const hasDevice = (numbers: Numbers, user: number, without: ReadonlySet<number>) => numbers.devices().some((device) => device.user === user && device.kind !== 'web' && !without.has(device.n));

/** The version of the last decision about a device's owner or a person's role (devices/sync/kinds/assigned.ts) as a text. */
function versionOf(deps: GiveDeps, key: string): string {
  const line = new Feed(deps.db, () => deps.clock.now()).get(ASSIGNED, key);
  return line ? `${line.l}:${line.at}:${line.by}` : '';
}
const deviceVersion = (deps: GiveDeps, n: number) => versionOf(deps, deviceKey(deps.numbers.device(n)!));
const personVersion = (deps: GiveDeps, user: UserEntry) => versionOf(deps, personKey(user.ref));

/** Whether a newer word about the device than the one that stands here was left out (devices/sync/apply.ts): it was decided anew elsewhere. */
function overtaken(deps: GiveDeps, device: DeviceEntry): boolean {
  const key = deviceKey(device);
  return leftOut(deps.db, key) >= Math.max(1, new Feed(deps.db, () => deps.clock.now()).get(ASSIGNED, key)?.l ?? 0);
}

/** The devices go to `user`. With each goes what their person has left: two PCs may do this apart (devices/sync/keep-one.ts). */
function moveTo(deps: GiveDeps, devices: readonly DeviceEntry[], user: number): void {
  const { numbers } = deps;
  const { n, ref } = numbers.user(devices[0]!.user)!;
  const keep = leftWith(numbers, n, new Set(devices.map((device) => device.n)));
  for (const device of devices) {
    noteGift(deps.db, deviceKey(device), { from: ref, keep }, deps.clock.now());
    numbers.put({ list: 'devices', entry: { ...numbers.device(device.n)!, user } });
  }
}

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
    if (device.kind === 'web') refuse('conflict', `${device.name} is a browser: it belongs to whoever signed in there. Sign in again as the other person.`);
    return device.removedAt === undefined ? device : refuse('conflict', `${device.name} was removed from the company.`);
  });
  if (!chosen.length) refuse('bad_request', 'Choose a device.');
  const left = numbers.user(chosen[0]!.user) ?? refuse('not_found', 'Person not found.');
  if (chosen.some((device) => device.user !== left.n)) refuse('bad_request', 'Choose devices of one person.');
  const to = presentUser(deps, input.to);
  if (to.n === left.n) refuse('conflict', `${chosen[0]!.name} belongs to ${to.name} already.`);
  const no = mayMove(numbers, me.user.ref, chosen[0]!, to.ref); // by the lists: 'human' is the company's first person on every PC
  if (no) refuse('conflict', no);
  const moved = new Set(chosen.map((device) => device.n));
  if (!hasDevice(numbers, left.n, moved)) refuse('conflict', `${left.name} would have no device left.`);
  const becomes = input.ceo === true && to.role !== 'ceo';
  const selfMoves = moved.has(me.device);
  if (selfMoves && to.role !== 'ceo' && !becomes) refuse('conflict', `This device would no longer be a CEO's. Make ${to.name} a CEO in the same step.`);
  const name = input.name === undefined ? undefined : cleanName(input.name);
  if (name !== undefined && left.ref === HUMAN_ID && me.user.n === left.n && !selfMoves) refuse('bad_request', 'This device stays with that person: their name is the one in the profile.');

  const alone = !hasDevice(numbers, to.n, new Set());
  const joins = people.require(to.ref).status === 'invited';
  whole(deps, [to.ref, left.ref], () => {
    if (joins) people.setJoined(to.ref, true);
    if (becomes) people.save({ id: to.ref, role: 'ceo' }, HUMAN_ID, ONE_LINE); // first: this device is a CEO's at every moment
    moveTo(deps, chosen, to.n);
    if (name !== undefined) rename(deps, left, name); // last: the first user's name is the profile's while this device is theirs
    record(deps, to.ref, 'devices_given', {
      devices: chosen.map((device) => device.ref!), from: left.ref,
      ...(name !== undefined ? { name: { was: left.name, now: name } } : {}),
      ...(becomes ? { ceo: becomes } : {}),
      ...(joins ? { joined: joins } : {}),
      ...(alone ? { alone } : {}),
      left: { devices: chosen.map((device) => deviceVersion(deps, device.n)), person: personVersion(deps, to) },
    });
  });
  return refsOf(numbers, left.n, to.n);
}

/**
 * The last gift this device was in, while it can go back: none given back since, its devices with that person and not decided
 * anew, nor the role it gave (one taken away since is left alone: `member` false), and the person keeps a device if they had one.
 * `invited`: they joined with this gift alone – no device or browser of theirs beside it, no joining since – and are invited again.
 */
function lastGift(deps: GiveDeps, ref: string): { gift: Gift; at: number; from: UserEntry; to: UserEntry; devices: DeviceEntry[]; member: boolean; invited: boolean } {
  const { numbers, people } = deps;
  const me = leader(numbers);
  const line = people.repo.auditWith(['devices_given', 'devices_returned']).find((entry) => (entry.details as unknown as Gift).devices?.includes(ref));
  if (line?.action !== 'devices_given') return refuse('not_found', 'This device was not given to anyone.');
  const gift = line.details as unknown as Gift;
  const to = numbers.userOf(line.personId) ?? refuse('not_found', 'Person not found.');
  const devices = gift.devices.map((id) => numbers.deviceByRef(id));
  if (!devices.every((device) => device && device.removedAt === undefined && device.user === to.n)) refuse('conflict', 'The devices given together are no longer all with that person.');
  const back = devices as DeviceEntry[];
  const member = gift.ceo === true && to.role === 'ceo';
  const changed = `${to.name} or the devices were changed since: use Belongs to… for a device, People for the role.`;
  if (back.some((device, i) => deviceVersion(deps, device.n) !== gift.left?.devices[i]) || (member && personVersion(deps, to) !== gift.left?.person)) refuse('conflict', changed);
  if (!gift.alone && !hasDevice(numbers, to.n, new Set(back.map((device) => device.n)))) refuse('conflict', `${to.name} would have no device left.`);
  const from = presentUser(deps, gift.from);
  const own = addTheirOwn(numbers);
  if (member) own.delete(to.ref); // they are no CEO any more in the same step
  const no = mayMove(numbers, me.user.ref, back[0]!, from.ref, own);
  if (no) refuse('conflict', no);
  if (back.some((device) => overtaken(deps, device))) refuse('conflict', changed); // after whose the device is: that says more
  const invited = gift.joined === true && people.get(to.ref)?.status === 'active'
    && !listedDevices(numbers).some((device) => device.user === to.n && !gift.devices.includes(device.ref!))
    && !people.repo.auditWith(['joined']).some((entry) => entry.personId === to.ref && entry.at >= line.at);
  return { gift, at: line.at, from, to, devices: back, member, invited };
}

/** What giveBack would do for this device, and whom it cannot go to from here; empty when there is neither. */
export function givenWith(deps: GiveDeps, ref: string): DeviceGift {
  const { numbers } = deps;
  const device = numbers.deviceByRef(ref);
  const me = numbers.user(numbers.self()?.user ?? 0);
  const refused: Record<string, string> = {};
  if (device && isCeo(me)) for (const user of numbers.users()) {
    const no = user.kind === 'human' ? mayMove(numbers, me!.ref, device, user.ref) : undefined;
    if (no) refused[user.ref] = no;
  }
  return { ...wayBack(deps, ref), ...(Object.keys(refused).length ? { refused } : {}) };
}

function wayBack(deps: GiveDeps, ref: string): DeviceGift {
  try {
    const { at, from, devices, member, invited } = lastGift(deps, ref);
    return { back: { to: from.name, at, devices: devices.map((device) => device.name), ...(member ? { member } : {}), ...(invited ? { invited } : {}) } };
  } catch (error) {
    if (error instanceof WorkforceError) return {};
    throw error;
  }
}

/** The reverse of the last gift this device was in: the devices, the name, the role and the joining it changed, as they were. */
export function giveBack(deps: GiveDeps, ref: string): string[] {
  const { numbers, people } = deps;
  const { gift, from, to, devices, member, invited } = lastGift(deps, ref);
  whole(deps, [to.ref, from.ref], () => {
    if (gift.name && numbers.user(from.n)?.name === gift.name.now) rename(deps, from, gift.name.was); // a name changed since stays
    moveTo(deps, devices, from.n);
    if (member) people.save({ id: to.ref, role: 'member' }, HUMAN_ID, ONE_LINE); // with the rights and manager they have as one
    if (invited) people.setJoined(to.ref, false);
    record(deps, to.ref, 'devices_returned', { devices: gift.devices, from: gift.from });
  });
  return refsOf(numbers, from.n, to.n);
}

const refsOf = (numbers: Numbers, ...users: number[]): string[] => listedDevices(numbers).flatMap((device) => (device.ref && users.includes(device.user) ? [device.ref] : []));
