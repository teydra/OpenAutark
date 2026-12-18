// The numbers lists first: before two devices of the company pull from each other for the first time on a link, both
// users and devices lists are exchanged ('sync.lists'), and each side takes the other's through the numbers island
// (numbers.take – one merge rule on both sides: of two entries with one number the earlier keeps it, the other moves to
// the next free number). So two devices that both started as number 1 never meet two different things under one id; ids
// that moved keep their lines in the change list. One company: every link exchanges them – a member's device too; what a
// member's device says of users it may not decide is taken as a member (roles come from a CEO user). An employee's PC
// from before is placed in the company's lists here instead (switch.ts): the answer carries its numbers, and it joins
// them (numbers.join). After every exchange each device row's relation follows the lists (core.onLists), and the other
// side's call makes this device ask it for what is new.
// Owns: the lists exchange and carrying out a switch. Never: merges lists (runtime/numbers) or decides who may place
// whom (switch.ts).

import { WorkforceError } from '../../../shared/errors.ts';
import type { Renumbered, UserEntry, DeviceEntry } from '../../numbers/types.ts';
import type { DeviceSync } from './pull.ts';
import { isJoin, joinFor, listsOf, mayJoin, sameCompany, type Join, type Lists } from './switch.ts';

export const LISTS_METHOD = 'sync.lists';

/** Lists as they came; `member`: they came from a member's device – a user it adds is a member (only a CEO user's device gives roles). */
function listsIn(value: unknown, member = false): Lists {
  const lists = (value ?? {}) as { users?: unknown; devices?: unknown };
  const users = (Array.isArray(lists.users) ? lists.users.filter((user): user is UserEntry => Boolean(user) && Number.isSafeInteger((user as UserEntry).n) && typeof (user as UserEntry).ref === 'string') : [])
    .map((user) => (member && user.role === 'ceo' ? { ...user, role: 'member' as const } : user));
  const devices = Array.isArray(lists.devices) ? lists.devices.filter((device): device is DeviceEntry => Boolean(device) && Number.isSafeInteger((device as DeviceEntry).n)) : [];
  return { users, devices };
}

/** Send my lists, take the other's answer – or the join it placed this device with. */
export async function takeLists(core: DeviceSync, id: string): Promise<void> {
  const answer = await core.s.devices.call(id, LISTS_METHOD, listsOf(core));
  // It takes this device for a PC from before: placed when it may place it, never merged. A PC on 0.3.67 also answers so when
  // only an owner differs in lists of one company (switch.ts sameCompany): those are taken like any others.
  if (isJoin(answer) && !sameCompany(answer, listsOf(core))) {
    if (joined(core, id, answer)) return;
    throw new WorkforceError('forbidden', 'That device placed this one in the company, but it may not place this device.');
  }
  renumber(core, core.numbers.take(listsIn(answer, core.peer(id)?.user.role !== 'ceo')));
  core.onLists?.();
}

/** 'sync.lists' from a device of this company: its lists taken here, mine answered – or, for a PC from before, its place in mine. */
export function receiveLists(core: DeviceSync, params: unknown, id: string): Lists | Join {
  const peer = core.peer(id);
  if (!peer) throw new WorkforceError('forbidden', 'Only a device of this company exchanges the numbers lists.');
  const theirs = listsIn(params, peer.user.role !== 'ceo');
  const join = joinFor(core, theirs, id);
  if (join) { core.s.log.info('a PC from before is placed in the company', { peer: id, user: join.me.user, device: join.me.device }); return join; }
  renumber(core, core.numbers.take(theirs));
  core.onLists?.();
  void core.pull(id); // its link is up: what it has new is asked for now
  return listsOf(core);
}

/** The switch from this side (an employer's PC this device from before has no number for); true when it placed this device. */
export async function switchTo(core: DeviceSync, id: string): Promise<boolean> {
  try {
    const answer = await core.s.devices.call(id, LISTS_METHOD, listsOf(core));
    if (isJoin(answer) && joined(core, id, answer)) return true;
    core.s.log.info('sync waits: that device did not place this PC in the company yet', { peer: id });
  } catch (error) {
    core.s.log.info('switch to the company not done', { peer: id, error: String((error as Error)?.message ?? error) });
  }
  return false;
}

/** A join from `id` taken when this device may (switch.ts mayJoin): numbers.join, the change list's ids with it. */
function joined(core: DeviceSync, id: string, answer: Join): boolean {
  if (!mayJoin(core, id, answer)) return false;
  const moved = core.numbers.join({ users: answer.users, devices: answer.devices }, answer.me);
  renumber(core, moved);
  core.onLists?.();
  core.s.log.info('this PC is a device of the company now', { user: answer.me.user, device: answer.me.device, users: moved.users.length, devices: moved.devices.length });
  return true;
}

/** Ids that moved keep their lines; the users' and devices' own lines are noted anew under their numbers. */
export function renumber(core: DeviceSync, moved: Renumbered): void {
  if (!moved.users.length && !moved.devices.length && !moved.ids.length) return;
  core.s.db.tx(() => {
    core.feed.renamed(moved.ids);
    if (moved.users.length || moved.devices.length) core.s.db.run("DELETE FROM feed WHERE kind IN ('users', 'devices')");
  });
  for (const user of core.numbers.users()) void core.touch('users', String(user.n));
  for (const device of core.numbers.devices({ withRemoved: true })) void core.touch('devices', String(device.n));
  core.s.log.info('sync renumbered', { users: moved.users, devices: moved.devices, ids: moved.ids.length });
}
