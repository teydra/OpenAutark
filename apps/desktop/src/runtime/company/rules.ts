// Who may do what in a company, and what a link between two devices carries until the version-vector sync (identity-sync
// §3.2 Authority, P5 30.11.2026) – read from the users and devices lists (runtime/numbers):
// - any device of the company may accept a new member and a device for a new user or for its own user, and may rename
//   itself; adding a device for another existing user, changing roles or managers of existing users and a new Company ID
//   are taken only from a device of a CEO user – and a CEO who has a device adds their next ones themselves: no other CEO
//   accepts one for them (addsOwn), gives them one or gives one of theirs away (mayMove);
// - every device of the company removes every other one, a CEO's too (Stanislaus 23.12.2026: the users of a company trust
//   each other). An app from before believes only a CEO's device: a CEO's PC signs such a removal again (index.ts confirmed);
// - the entry of a device not held here yet is taken only from who may bring it, on every way it comes – the lists
//   exchange, the sync, the row in a hello (mayPlace, placeable; devices/sync/lists.ts and access.ts, trust.ts);
// - which devices show a pairing request: for a Company ID every device of the company, for a Personal ID only that
//   person's own devices (CEO 17.12.2026: a My ID join is confirmed by devices of the same user);
// - the relation a device row is stored with, from the two users (until P6 replaces the link kinds of devices/sync/home.ts
//   with access by user): the same user or two CEO users – my own (link kind 'ceo'); a CEO user's device to a member's –
//   that person's device (`personId`, 'employee'); a member's device to a CEO user's – the company's (`joinedAs`
//   'employee', 'employer'); two members' devices – colleagues (`joinedAs` 'colleague': in the list, not linked by the mesh
//   until P6 decides what colleagues share). It says how rows are stored and PCs are linked, never whose rights a phone
//   has: those are its own user's alone, also between two CEO users (devices/phones/whose.ts).
// Owns: these rules. Never: storage, links or the person's answer.

import { pairedLater } from '../numbers/pairing.ts';
import type { DeviceEntry, Numbers, UserEntry } from '../numbers/types.ts';

/** How a device row is stored here (devices/repo.ts allow column). */
export interface Relation { personId?: string; joinedAs?: 'employee' | 'colleague' }

/** The devices held here from now on (heard.ts restoreHolds): a pause on this PC, never a removal, and none for a phone paired again. */
export function setHolds(numbers: Numbers, devices: ReadonlyMap<string, { ref?: string }>): void { numbers.hold?.(devices); }

/** The entry of this key in the list here, held or not; undefined: none, or it is removed. */
export function listedDevice(numbers: Numbers, key: string | undefined): DeviceEntry | undefined {
  const device = key ? numbers.deviceByKey(key) : undefined;
  return device?.removedAt === undefined ? device : undefined;
}

/**
 * Every device in the list here that is not removed, the held ones too: whoever asks which devices somebody has asks this.
 * `numbers.devices()` leaves the held ones out – that is the question who has a say, a link or a tick.
 */
export const listedDevices = (numbers: Pick<Numbers, 'devices'>): DeviceEntry[] => numbers.devices({ withRemoved: true }).filter((device) => device.removedAt === undefined);

/** The entry of this key when it is held here: listed, not removed, and without a say until it is let go. */
export function heldDevice(numbers: Numbers, key: string | undefined): DeviceEntry | undefined {
  const device = listedDevice(numbers, key);
  return device && numbers.held?.(device) ? device : undefined;
}

/** The listed device with this key that has a say here: neither removed nor held. */
export function liveDevice(numbers: Numbers, key: string | undefined): DeviceEntry | undefined {
  const device = listedDevice(numbers, key);
  return device && !numbers.held?.(device) ? device : undefined;
}

/** The user of the listed, not removed device with this key. */
export function userOfKey(numbers: Numbers, key: string | undefined): UserEntry | undefined {
  const device = liveDevice(numbers, key);
  return device ? numbers.user(device.user) : undefined;
}

/** Whether a listed, not removed device is the user's with this record id; one held here is. */
export function holdsDevice(numbers: Numbers | undefined, ref: string): boolean {
  const user = numbers?.userOf(ref);
  return user !== undefined && listedDevices(numbers!).some((device) => device.user === user.n);
}

export const isCeo = (user: UserEntry | undefined): boolean => user?.role === 'ceo' && user.status !== 'removed';
/** Whether more than one person of the company is a CEO: only then "a CEO's" does not yet say whose. */
export const severalCeos = (numbers: Pick<Numbers, 'users'>): boolean => numbers.users().filter((user) => user.kind === 'human' && isCeo(user)).length > 1;
export const isCeoDevice = (numbers: Numbers, key: string | undefined): boolean => isCeo(userOfKey(numbers, key));

/** The relation a device of user `theirs` is stored with on a device of user `mine`. */
export function relationOf(numbers: Numbers, mine: number, theirs: number): Relation {
  if (mine === theirs) return {};
  const me = numbers.user(mine);
  const them = numbers.user(theirs);
  if (isCeo(me) && isCeo(them)) return {};
  if (isCeo(me)) return them ? { personId: them.ref } : { joinedAs: 'colleague' };
  if (isCeo(them)) return { joinedAs: 'employee' };
  return { joinedAs: 'colleague' };
}

/** A refusal, or undefined: a device for `forUser`, decided by user `by`. A CEO who has a device (a browser is none; one held here is) adds their own; one without gets the first from another CEO. */
export function addsOwn(numbers: Numbers, by: number, forUser: number): string | undefined {
  const user = numbers.user(forUser);
  if (by === forUser || !isCeo(user) || !listedDevices(numbers).some((device) => device.user === forUser && device.kind !== 'web')) return undefined;
  return addsTheirOwn(user!.name);
}
const addsTheirOwn = (name: string): string => `${name} is a CEO and adds their own devices: the device joins with ${name}'s My ID. If ${name} has no working device left, remove the lost ones from the company first; then you can add one.`;

/** Everyone addsOwn holds for, by record id: the CEOs who have a device. */
export const addTheirOwn = (numbers: Numbers): Set<string> =>
  new Set(numbers.users().filter((user) => addsOwn(numbers, -1, user.n) !== undefined).map((user) => user.ref));

/**
 * A refusal, or undefined: the listed `device` goes to the person `to`, by the word of a device of the person `by` (record
 * ids). A CEO who has a device gets one, and gives one away, only by the word of their own devices – the device itself is one
 * of them; a member's goes by any CEO's. Everyone asks this: the gift and the screen (company/give.ts), and what comes from
 * another device (devices/sync/access.ts), with `own` as it was before that answer: one gift can bring a role and several devices.
 */
export function mayMove(numbers: Numbers, by: string, device: DeviceEntry, to: string, own: ReadonlySet<string> = addTheirOwn(numbers)): string | undefined {
  const from = numbers.user(device.user);
  const next = numbers.userOf(to);
  if (!next || from?.n === next.n) return undefined;
  if (to !== by && own.has(to)) return addsTheirOwn(next.name);
  if (!from || from.ref === by || !own.has(from.ref) || device.removedAt !== undefined) return undefined;
  const theirs = `${device.name} belongs to ${from.name}, who is a CEO`;
  return to === by ? `${theirs}: remove it from the company on one of ${from.name}'s PCs; then it joins with ${next.name}'s My ID.` : `${theirs}: give it away on one of ${from.name}'s PCs.`;
}

/** A refusal (why not), or undefined: the device with key `decider` may accept a device for `forUser` ('new': a new user). */
export function mayAccept(numbers: Numbers, decider: string, forUser: number | 'new', own = false): string | undefined {
  const user = userOfKey(numbers, decider);
  if (!user) return 'This device is not in the company\'s devices list.';
  if (forUser === 'new' || forUser === user.n) return undefined;
  if (!own && isCeo(user)) return addsOwn(numbers, user.n, forUser);
  return own ? 'Only a device of the person whose My ID was typed confirms it.' : 'Only a device of that person or of a CEO adds a device for an existing person.';
}

/** The same for a decline: as mayAccept, but a Company ID join any CEO's device declines, also one that names another CEO. */
export function mayDecline(numbers: Numbers, decider: string, forUser: number | 'new', own = false): string | undefined {
  return !own && isCeoDevice(numbers, decider) ? undefined : mayAccept(numbers, decider, forUser, own);
}

/**
 * A refusal, or undefined: the device with key `decider` may let go of `device`, which is held here (heard.ts). As mayAccept for an
 * existing person, except that what is held does not count as a device its person has: a CEO whose only PC waits here could never
 * be kept otherwise, only removed.
 */
export function mayKeep(numbers: Numbers, decider: string, device: Pick<DeviceEntry, 'user'>): string | undefined {
  const user = userOfKey(numbers, decider);
  if (!user) return 'This device is not in the company\'s devices list.';
  if (device.user === user.n) return undefined;
  if (!isCeo(user)) return 'Only a device of that person or of a CEO keeps it.';
  const owner = numbers.user(device.user);
  if (!isCeo(owner) || !numbers.devices().some((one) => one.user === device.user && one.kind !== 'web')) return undefined;
  return `${owner!.name} is a CEO and keeps their own devices: press Keep in Settings › Devices on one of them.`;
}

/**
 * Whether the entry of a device not held here is taken from a device of user `by`; `forUser`: whose it is by that entry,
 * as this device knows them (undefined: nobody it knows – taken from no one). A person's own devices bring theirs. A CEO's
 * device brings the members' and passes on another CEO's, but none for the CEO this device belongs to: they add their own
 * (addsOwn). A member's device brings besides only the first device of a new person (mayAccept 'new') – meant for anyone who
 * never had a device here, also where mayAccept refuses it by hand: the person's line can come before their device's, and
 * nothing in the lists tells a new person from one a CEO added earlier.
 */
export function mayPlace(numbers: Numbers, by: number, forUser: UserEntry | undefined): boolean {
  const sender = numbers.user(by);
  if (!forUser || !sender) return false;
  if (forUser.n === by) return true;
  if (isCeo(sender)) return !(isCeo(forUser) && forUser.n === numbers.self()?.user);
  return forUser.kind === 'human' && forUser.status === 'active' && !isCeo(forUser) && !numbers.devices({ withRemoved: true }).some((device) => device.user === forUser.n);
}

/**
 * The device held here that `entry` is about: the one with its key, for an entry without a key the one with its row id. A
 * device that left stands only for itself: another entry under its key is a new one, which mayPlace has to let in (and
 * the key stays out all the same, unless it is a phone paired again after that: numbers/lists.ts put). So is a phone's later
 * pairing for somebody else: it is asked for the person it names, never for the one who had the phone before.
 */
export function heldAs(numbers: Numbers, entry: DeviceEntry): DeviceEntry | undefined {
  const row = entry.key ? numbers.deviceByKey(entry.key) : entry.ref ? numbers.deviceByRef(entry.ref) : undefined;
  if (row?.kind === 'phone' && entry.kind === 'phone' && pairedLater(entry, row)) return row.user === entry.user ? row : undefined;
  return row?.removedAt === undefined || entry.removedAt !== undefined || row.ref === entry.ref ? row : undefined;
}

/**
 * The entries of `theirs.devices` that numbers.take may have, `theirs` coming from a device of user `by`: those held here
 * already (whose they are stays as it is here) and those mayPlace lets in. Whose one is goes by the person's record in the
 * same list, as take reads it, never by the number alone: numbers can differ until both lists are one. An entry that came
 * without any users is in the company's numbers. The first device a member's device brings for a new person is one within a
 * list too: of several the one added first, as when they come one after the other.
 */
export function placeable(numbers: Numbers, by: number, theirs: { users: UserEntry[]; devices: DeviceEntry[] }): DeviceEntry[] {
  const userOf = (n: number): UserEntry | undefined => {
    if (!theirs.users.length) return numbers.user(n);
    const ref = theirs.users.find((user) => user.n === n)?.ref;
    if (ref === undefined) return undefined;
    return numbers.userOf(ref) ?? { ...theirs.users.find((user) => user.ref === ref)!, n: 0 }; // new here: no number of this list yet
  };
  const brought = new Set<string>(); // new persons, by their record: two numbers of a list can name the same one
  const may = new Set([...theirs.devices].sort((a, b) => a.addedAt - b.addedAt || a.n - b.n).filter((entry) => {
    const user = userOf(entry.user);
    if (heldAs(numbers, { ...entry, user: user?.n ?? entry.user })) return true;
    if (!user || !mayPlace(numbers, by, user)) return false;
    if (user.n === by || isCeo(numbers.user(by))) return true;
    if (brought.has(user.ref)) return false;
    brought.add(user.ref);
    return true;
  }));
  return theirs.devices.filter((entry) => may.has(entry));
}

/** A refusal, or undefined: the device with key `by` may remove devices – every one the company lists, whoever's it is. */
export function mayRemove(numbers: Numbers, by: string): string | undefined {
  const user = userOfKey(numbers, by);
  return user && user.status !== 'removed' ? undefined : 'This device is not in the company\'s devices list.';
}

/**
 * Whether a device of `user` says by the sync alone, unsigned, that `device` left (22.12.2026, 1.6.1): a CEO user's device
 * of every one; a member's device of that member's own phones – what it may add (mayAccept) it may also end – and of a
 * device without a key, which nobody can sign away. Every other one a member's device removes with its signature
 * (mayRemove): an app from before would refuse the line, and it would wait there for good.
 */
export const saysRemoved = (user: UserEntry | undefined, device: Pick<DeviceEntry, 'kind' | 'user' | 'key'>): boolean =>
  user !== undefined && user.status !== 'removed' && (isCeo(user) || !device.key || (device.kind === 'phone' && device.user === user.n));

/**
 * Whether `entry` brings back a key that was taken out at `at` (signed): only a phone's pairing strictly later than that. As
 * every person of the company may take a device out, each may also pair a phone again; for whom is mayAccept's and mayPlace's.
 */
export const bringsBack = (entry: Pick<DeviceEntry, 'kind' | 'addedAt'>, at: number): boolean => entry.kind === 'phone' && entry.addedAt > at;

/** Whether a phone taken out at `at` was paired again since, as this device knows it: that removal says nothing about it any more. */
export const isBack = (numbers: Numbers, key: string, at: number): boolean =>
  numbers.devices({ withRemoved: true }).some((device) => device.key === key && bringsBack(device, at));

/** A refusal, or undefined: the device `by` may change roles or managers of existing users, or the Company ID. */
export function mayLead(numbers: Numbers, by: string): string | undefined {
  return isCeoDevice(numbers, by) ? undefined : 'Only a device of a CEO changes this.';
}

/** Whether the device with key `key` shows a request for this code: a Company ID everywhere, a Personal ID on that person's devices only. */
export function mayShow(numbers: Numbers, key: string, wanted: { kind: 'company' } | { kind: 'personal'; user: number }): boolean {
  const user = userOfKey(numbers, key);
  if (!user) return false;
  return wanted.kind === 'company' || wanted.user === user.n; // a My ID join: only that person's devices
}
