// Who may do what in a company, and what a link between two devices carries until the version-vector sync (identity-sync
// §3.2 Authority, P5 30.11.2026) – read from the users and devices lists (runtime/numbers):
// - any device of the company may accept a new member and a device for a new user or for its own user, and may rename
//   itself; adding a device for another existing user, changing roles or managers of existing users, removing devices and
//   a new Company ID are taken only from a device of a CEO user;
// - which devices show a pairing request: for a Company ID every device of the company, for a Personal ID that person's
//   own devices and every CEO user's device;
// - the relation a device row is stored with, from the two users (until P6 replaces the link kinds of devices/sync/home.ts
//   with access by user): the same user or two CEO users – my own (link kind 'ceo'); a CEO user's device to a member's –
//   that person's device (`personId`, 'employee'); a member's device to a CEO user's – the company's (`joinedAs`
//   'employee', 'employer'); two members' devices – colleagues (`joinedAs` 'colleague': in the list, not linked by the mesh
//   until P6 decides what colleagues share).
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

export const isCeo = (user: UserEntry | undefined): boolean => user?.role === 'ceo' && user.status !== 'removed';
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

/** A refusal (why not), or undefined: the device with key `decider` may accept a device for `forUser` ('new': a new user). */
export function mayAccept(numbers: Numbers, decider: string, forUser: number | 'new'): string | undefined {
  const user = userOfKey(numbers, decider);
  if (!user) return 'This device is not in the company\'s devices list.';
  if (forUser === 'new' || forUser === user.n || isCeo(user)) return undefined;
  return 'Only a device of that person or of a CEO adds a device for an existing person.';
}

/** A refusal, or undefined: the device with key `by` may remove devices (a CEO user's device). */
export function mayRemove(numbers: Numbers, by: string): string | undefined {
  return isCeoDevice(numbers, by) ? undefined : 'Only a device of a CEO removes devices.';
}

/** A refusal, or undefined: the device `by` may rename the device `target` (itself, or any from a CEO user's device). */
export function mayRename(numbers: Numbers, by: string, target: string): string | undefined {
  return by === target || isCeoDevice(numbers, by) ? undefined : 'A device renames itself; other devices only a CEO renames.';
}

/** A refusal, or undefined: the device `by` may change roles or managers of existing users, or the Company ID. */
export function mayLead(numbers: Numbers, by: string): string | undefined {
  return isCeoDevice(numbers, by) ? undefined : 'Only a device of a CEO changes this.';
}

/** Whether the device with key `key` shows a request for this code: a Company ID everywhere, a Personal ID on that person's and the CEOs' devices. */
export function mayShow(numbers: Numbers, key: string, wanted: { kind: 'company' } | { kind: 'personal'; user: number }): boolean {
  const user = userOfKey(numbers, key);
  if (!user) return false;
  return wanted.kind === 'company' || wanted.user === user.n || isCeo(user);
}
