// The switch of an employee's PC from before the one-company model (it was a company of its own linking to its
// employer's PC) into a device of the one company, once, at its first lists exchange with a device holding the
// company's lists (lists.ts carries it out): the answering side sees the asker's device belongs to the founder of the
// asker's lists while its own list gives that device to another user, and – when it may place it and holds the lists –
// answers with its lists and the asker's numbers (`joinFor`); the asker takes them with numbers.join only while its
// user is `human` and only from its employer's PC or an own device that switched first (`mayJoin`).
// Other lists of the same company are never from before, whoever they say a device belongs to: a PC that was off while it was
// given to another person (company/give.ts), or while that was undone, still names the old one – its line in the change list
// settles that, for that one device (`sameCompany`).
// When the employer's PC has no number here, the employee's PC starts it itself (`needsSwitch` → lists.ts switchTo).
// Owns: telling a device from before and who may place whom. Never: merges lists (runtime/numbers) or decides access.

import { heldDevice } from '../../company/rules.ts';
import type { DeviceEntry, UserEntry } from '../../numbers/types.ts';
import { DevicesRepo } from '../repo.ts';
import { isSeat } from './home.ts';
import type { DeviceSync } from './pull.ts';

/** The founding CEO's record id – user 1 of a company made on a device (numbers/store.ts OWNER_REF). */
const FOUNDER = 'human';

export interface Lists { users: UserEntry[]; devices: DeviceEntry[] }
/** The answer that places a PC from before: the company's lists and its numbers in them. */
export interface Join extends Lists { me: { user: number; device: number } }

export const listsOf = (core: Pick<DeviceSync, 'numbers'>): Lists => ({ users: core.numbers.users(), devices: core.numbers.devices({ withRemoved: true }) });

/**
 * `own` are lists of the company `company` lists: its first device has the same number in them. A PC from before does not
 * know that device (its employer's PC has no number there, numbers/ensure.ts); no entry ever leaves the lists.
 */
export function sameCompany(company: Lists, own: Lists): boolean {
  const first = company.devices.reduce<DeviceEntry | undefined>((low, device) => (device.key && (!low || device.n < low.n) ? device : low), undefined);
  return first !== undefined && own.devices.some((device) => device.n === first.n && device.key === first.key);
}

/** This device's own user is the founder of its lists (a PC from before, or the company's own CEO). */
function founder(core: DeviceSync): boolean {
  const me = core.numbers.self();
  return me !== undefined && core.numbers.user(me.user)?.ref === FOUNDER;
}

/** This device holds lists of its own although it joined another company as an employee before P5 (an employer's PC is stored here). */
export function ownLists(core: DeviceSync): boolean {
  return founder(core) && isSeat(core.s.db, 'ever');
}

/** `id` is an employer's PC this device from before has no number for: the switch comes before any sync with it. */
export function needsSwitch(core: DeviceSync, id: string): boolean {
  const record = new DevicesRepo(core.s.db).get(id);
  return Boolean(record?.publicKey && record.kind === 'pc' && record.joinedAs === 'employee' && !record.revokedAt && !core.numbers.deviceByKey(record.publicKey)) && ownLists(core);
}

export const isJoin = (value: unknown): value is Join => {
  const me = (value as Join | undefined)?.me;
  return Boolean(me) && Number.isSafeInteger(me!.user) && Number.isSafeInteger(me!.device) && Array.isArray((value as Join).users) && Array.isArray((value as Join).devices);
};

/**
 * The answering side: the lists of the device `id` show it as a PC from before (see the header) – its numbers in my lists,
 * or undefined (no join: the lists are merged as usual).
 */
export function joinFor(core: DeviceSync, theirs: Lists, id: string): Join | undefined {
  const key = new DevicesRepo(core.s.db).get(id)?.publicKey;
  const mine = key ? core.numbers.deviceByKey(key) : undefined;
  const own = key ? theirs.devices.find((device) => device.key === key) : undefined;
  if (!mine || !own || mine.removedAt !== undefined) return undefined;
  const theirsSays = theirs.users.find((user) => user.n === own.user)?.ref;
  const iSay = core.numbers.user(mine.user);
  if (theirsSays !== FOUNDER || !iSay || iSay.ref === FOUNDER || ownLists(core) || sameCompany(listsOf(core), theirs)) return undefined;
  const me = core.numbers.self();
  const myUser = me ? core.numbers.user(me.user) : undefined;
  if (!me || !(myUser?.role === 'ceo' || me.user === mine.user)) return undefined; // §3.2: a CEO user's device, or one of that user's own
  return { ...listsOf(core), me: { user: mine.user, device: mine.n } };
}

/** The asking side: whether this device takes the join the device `id` answered (see the header). */
export function mayJoin(core: DeviceSync, id: string, answer: Join): boolean {
  const repo = new DevicesRepo(core.s.db);
  const record = repo.get(id);
  const key = record?.publicKey;
  const before = core.numbers.self();
  if (!key || heldDevice(core.numbers, key) || !before || !founder(core) || sameCompany(answer, listsOf(core))) return false;
  const placer = answer.devices.find((device) => device.key === key);
  const placerUser = placer ? answer.users.find((user) => user.n === placer.user) : undefined;
  const mineThere = answer.devices.find((device) => device.n === answer.me.device);
  const selfKey = repo.self()?.publicKey;
  if (!placer || !placerUser || !mineThere || mineThere.user !== answer.me.user || (selfKey && mineThere.key && mineThere.key !== selfKey)) return false;
  // Who places me is told by what I hold, never by its answer: my employer's PC, or one of my own devices that switched first.
  return record.joinedAs === 'employee' || core.numbers.deviceByKey(key)?.user === before.user;
}
