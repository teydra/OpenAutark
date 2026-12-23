// Who may do what in a company, and what a link between two devices carries until the version-vector sync (identity-sync
// §3.2 Authority, P5 30.11.2026) – read from the users and devices lists (runtime/numbers):
// - any device of the company may accept a new member and a device for a new user or for its own user, and may rename
//   itself; adding a device for another existing user, changing roles or managers of existing users, removing devices and
//   a new Company ID are taken only from a device of a CEO user – and a CEO who has a device adds their next ones
//   themselves: no other CEO accepts or gives one for them (addsOwn; company/give.ts asks it too);
// - which devices show a pairing request: for a Company ID every device of the company, for a Personal ID only that
//   person's own devices (CEO 17.12.2026: a My ID join is confirmed by devices of the same user);
// - the relation a device row is stored with, from the two users (until P6 replaces the link kinds of devices/sync/home.ts
//   with access by user): the same user or two CEO users – my own (link kind 'ceo'); a CEO user's device to a member's –
//   that person's device (`personId`, 'employee'); a member's device to a CEO user's – the company's (`joinedAs`
//   'employee', 'employer'); two members' devices – colleagues (`joinedAs` 'colleague': in the list, not linked by the mesh
//   until P6 decides what colleagues share). It says how rows are stored and PCs are linked, never whose rights a phone
//   has: those are its own user's alone, also between two CEO users (devices/phones/whose.ts).
// Owns: these rules. Never: storage, links or the person's answer.

import type { DeviceEntry, Numbers, UserEntry } from '../numbers/types.ts';

/** How a device row is stored here (devices/repo.ts allow column). */
export interface Relation { personId?: string; joinedAs?: 'employee' | 'colleague' }

/** The listed, not removed device with this key. */
export function liveDevice(numbers: Numbers, key: string | undefined): DeviceEntry | undefined {
  const device = key ? numbers.deviceByKey(key) : undefined;
  return device && device.removedAt === undefined ? device : undefined;
}

/** The user of the listed, not removed device with this key. */
export function userOfKey(numbers: Numbers, key: string | undefined): UserEntry | undefined {
  const device = liveDevice(numbers, key);
  return device ? numbers.user(device.user) : undefined;
}

/** Whether a listed, not removed device is the user's with this record id. */
export function holdsDevice(numbers: Numbers | undefined, ref: string): boolean {
  const user = numbers?.userOf(ref);
  return user !== undefined && numbers!.devices().some((device) => device.user === user.n);
}

export const isCeo = (user: UserEntry | undefined): boolean => user?.role === 'ceo' && user.status !== 'removed';
/** Whether more than one person of the company is a CEO: only then "a CEO's" does not yet say whose. */
export const severalCeos = (numbers: Numbers): boolean => numbers.users().filter((user) => user.kind === 'human' && isCeo(user)).length > 1;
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

/** A refusal, or undefined: a device for `forUser`, decided by user `by`. A CEO who has a device (a browser is none) adds their own; one without gets the first from another CEO. */
export function addsOwn(numbers: Numbers, by: number, forUser: number): string | undefined {
  const user = numbers.user(forUser);
  if (by === forUser || !isCeo(user) || !numbers.devices().some((device) => device.user === forUser && device.kind !== 'web')) return undefined;
  return `${user!.name} is a CEO and adds their own devices: the device joins with ${user!.name}'s My ID. If ${user!.name} has no working device left, remove the lost ones from the company first; then you can add one.`;
}

/** A refusal (why not), or undefined: the device with key `decider` may accept a device for `forUser` ('new': a new user). */
export function mayAccept(numbers: Numbers, decider: string, forUser: number | 'new', own = false): string | undefined {
  const user = userOfKey(numbers, decider);
  if (!user) return 'This device is not in the company\'s devices list.';
  if (forUser === 'new' || forUser === user.n) return undefined;
  if (!own && isCeo(user)) return addsOwn(numbers, user.n, forUser);
  return own ? 'Only a device of the person whose My ID was typed confirms it.' : 'Only a device of that person or of a CEO adds a device for an existing person.';
}

/** A refusal, or undefined: the device with key `by` may remove devices (a CEO user's device). */
export function mayRemove(numbers: Numbers, by: string): string | undefined {
  return isCeoDevice(numbers, by) ? undefined : 'Only a device of a CEO removes devices.';
}

/**
 * Whether a device of `user` says by the sync that `device` left (22.12.2026, 1.6.1): a CEO user's device of every one, a
 * member's device only of that member's own phones – what it may add (mayAccept) it may also end. Signed for all is only a
 * CEO's removal (mayRemove).
 */
export const saysRemoved = (user: UserEntry | undefined, device: Pick<DeviceEntry, 'kind' | 'user'>): boolean =>
  user !== undefined && user.status !== 'removed' && (isCeo(user) || (device.kind === 'phone' && device.user === user.n));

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
