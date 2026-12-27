// The numbers lists first: before two devices of the company pull from each other for the first time on a link, both
// users and devices lists are exchanged ('sync.lists'), and each side takes the other's through the numbers island
// (numbers.take – one merge rule on both sides: of two entries with one number the earlier keeps it, the other moves to
// the next free number). So two devices that both started as number 1 never meet two different things under one id; ids
// that moved keep their lines in the change list. One company: every link exchanges them – a member's device too; what a
// member's device says of users it may not decide is taken as a member (roles come from a CEO user), and a device not held
// here only from who may bring it (company/rules.ts placeable) – sorted out before the merge, so that no number moves for
// an entry that is not taken. An employee's PC from before is placed in the company's lists here instead (switch.ts): the
// answer carries its numbers, and it joins them (numbers.join). With the lists goes what was decided about their entries – whose a device is, a person's role
// (kinds/assigned.ts) –, so both sides see the same before any row flows (pull.ts). After every exchange nobody is left without
// a device by decisions made apart (keep-one.ts), each device row's relation follows the lists (core.onLists), and the
// other side's call makes this device ask it for what is new.
// Owns: the lists exchange and carrying out a switch. Never: merges lists (runtime/numbers) or decides who may place
// whom (switch.ts).

import { WorkforceError } from '../../../shared/errors.ts';
import { onMoved } from '../../numbers/index.ts';
import type { Renumbered, UserEntry, DeviceEntry } from '../../numbers/types.ts';
import { addedInTime, cameNow, endedByOther, noteBrought, noteJoined } from '../../company/heard.ts';
import { joinCompany } from '../../company/joined.ts';
import { listedDevice, placeable } from '../../company/rules.ts';
import { takenOut } from '../../company/state.ts';
import { current } from '../../numbers/lists.ts';
import { KvRepo } from '../../store/kv.ts';
import { DevicesRepo } from '../repo.ts';
import { errorText } from '../basics.ts';
import { endOfEarlier, mayHave, shapeOut } from './access.ts';
import { chatsRenamed } from './chat-hold.ts';
import { keepOne } from './keep-one.ts';
import { ASSIGNED } from './kinds/assigned.ts';
import type { Wire } from './kinds/kind.ts';
import type { DeviceSync } from './pull.ts';
import { wireOf } from './serve.ts';
import { isJoin, joinFor, listsOf, mayJoin, sameCompany, type Join, type Lists } from './switch.ts';

export const LISTS_METHOD = 'sync.lists';

/** Lists as they came; `member`: they came from a member's device – a user it adds is a member (only a CEO user's device gives roles). */
function listsIn(value: unknown, member = false): Lists {
  const lists = (value ?? {}) as { users?: unknown; devices?: unknown; earlier?: unknown };
  const users = (Array.isArray(lists.users) ? lists.users.filter((user): user is UserEntry => Boolean(user) && Number.isSafeInteger((user as UserEntry).n) && typeof (user as UserEntry).ref === 'string') : [])
    .map((user) => (member && user.role === 'ceo' ? { ...user, role: 'member' as const } : user));
  const devices = [lists.devices, lists.earlier].flatMap((some: unknown) => (Array.isArray(some) ? some : [])).filter((device): device is DeviceEntry => Boolean(device) && Number.isSafeInteger((device as DeviceEntry).n));
  return { users, devices };
}

/** Send my lists, take the other's answer – or the join it placed this device with. True: its word on whose a device is counts – it told what was
 *  decided, and by its own list it is a CEO user's (mine may be from before that changed). */
export async function takeLists(core: DeviceSync, id: string): Promise<boolean> {
  const answer = await core.s.devices.call(id, LISTS_METHOD, await listsFor(core, id));
  // It takes this device for a PC from before: placed when it may place it, never merged. A PC on 0.3.67 also answers so when
  // only an owner differs in lists of one company (switch.ts sameCompany): those are taken like any others.
  if (isJoin(answer) && !sameCompany(answer, listsOf(core))) {
    if (joined(core, id, answer)) return false;
    throw new WorkforceError('forbidden', 'That device placed this one in the company, but it may not place this device.');
  }
  const peer = core.peer(id);
  await taken(core, answer, listsIn(answer, peer?.user.role !== 'ceo'), id);
  const { users, devices } = listsIn(answer);
  const owner = devices.find((device) => device.key === peer?.device.key)?.user;
  return Array.isArray((answer as { assigned?: unknown } | undefined)?.assigned) && users.some((user) => user.n === owner && user.role === 'ceo');
}

/**
 * My lists for `id`, with what was decided about their entries: whose a device is, who is a CEO (kinds/assigned.ts).
 * `earlier`: the rows a phone paired again under its key had before – beside the list, because a PC on a version from before
 * 5.1.8 takes two entries of one key for one device and would give it the smaller number back.
 */
async function listsFor(core: DeviceSync, id: string): Promise<Lists & { earlier: DeviceEntry[]; assigned: Wire[] }> {
  const self = core.self();
  const peer = core.peer(id);
  const assigned: Wire[] = [];
  if (self && peer) for (const line of core.feed.of(ASSIGNED)) {
    const wire = await wireOf(core, line);
    if (wire && mayHave(core.s, wire, self, peer)) assigned.push(shapeOut(core.s, wire, self, peer));
  }
  if (!core.peer(id)) throw new WorkforceError('forbidden', 'Only a device of this company exchanges the numbers lists.');
  const { users, devices: all } = listsOf(core);
  const devices = all.filter((device) => device.removedAt === undefined || !endedByOther(core.s.db, core.numbers, device.key, self?.device.key)); // told signed only
  const now = new Set(current(devices).values());
  const isEarlier = (device: DeviceEntry): boolean => device.kind === 'phone' && Boolean(device.key) && !now.has(device);
  return { users, devices: devices.filter((device) => !isEarlier(device)), earlier: devices.filter(isEarlier), assigned };
}

/** The other device's lists and decisions, taken here; from then on both see the same owners and roles – or say that they do not (pull.ts). */
async function taken(core: DeviceSync, raw: unknown, lists: Lists, id: string): Promise<void> {
  const sender = core.peer(id);
  if (!sender) throw new WorkforceError('forbidden', 'Only a device of this company exchanges the numbers lists.');
  const at = core.s.clock.now();
  const devices = placeable(core.numbers, sender.user.n, lists).filter((entry) => !takenOut(core.s.db, core.numbers, entry) && !endOfEarlier(core.numbers, entry));
  const before = new Map(devices.filter((entry) => entry.key).map(({ key }) => [key, listedDevice(core.numbers, key)]));
  renumber(core, core.numbers.take({ users: lists.users, devices }, (entry) => addedInTime(core.s.db, core.numbers, entry, at)));
  for (const [key, was] of before) if (cameNow(listedDevice(core.numbers, key), was)) noteBrought(core.s.db, core.numbers, key, [sender.device.key], at);
  const assigned = (raw as { assigned?: unknown } | undefined)?.assigned;
  const peer = core.peer(id); // asked again: the merge can move its number
  if (peer && Array.isArray(assigned)) await core.apply(assigned.filter((wire) => (wire as Wire | null)?.k === ASSIGNED), peer, false);
  keepOne(core);
  core.onLists?.();
}

/** 'sync.lists' from a device of this company: its lists taken here, mine answered – or, for a PC from before, its place in mine. */
export async function receiveLists(core: DeviceSync, params: unknown, id: string): Promise<Lists | Join> {
  const peer = core.peer(id);
  if (!peer) throw new WorkforceError('forbidden', 'Only a device of this company exchanges the numbers lists.');
  const theirs = listsIn(params, peer.user.role !== 'ceo');
  const join = joinFor(core, theirs, id);
  if (join) { core.s.log.info('a PC from before is placed in the company', { peer: id, user: join.me.user, device: join.me.device }); return join; }
  await taken(core, params, theirs, id);
  void core.pull(id); // its link is up: what it has new is asked for now
  return listsFor(core, id);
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
  core.s.db.run('DELETE FROM feed WHERE kind = ?', [ASSIGNED]); // decided in a company of its own: the one it joins decides now
  new KvRepo(core.s.db).deletePrefix(ASSIGNED, '');
  const moved = joinCompany(core.s.db, core.numbers, { users: answer.users, devices: answer.devices }, answer.me);
  noteJoined(core.s.db, core.numbers, new DevicesRepo(core.s.db).get(id)!.publicKey!, answer.devices.map((device) => device.key), core.s.clock.now()); // the key mayJoin found there
  renumber(core, moved, true);
  core.onLists?.();
  core.s.log.info('this PC is a device of the company now', { user: answer.me.user, device: answer.me.device, users: moved.users.length, devices: moved.devices.length });
  return true;
}

/** Ids that moved with a number, whoever moved it (this exchange, a pairing, a join): the change list and the held chat list go on under the new ones. Returns the off switch. */
export function followMoves(core: DeviceSync): () => void {
  return onMoved(core.s.db, (ids) => {
    try {
      core.s.db.tx(() => core.feed.renamed(ids));
      chatsRenamed(core.s, ids);
    } catch (error) { core.s.log.warn('sync: moved ids not followed', { ids: ids.length, error: errorText(error) }); }
  });
}

/**
 * After a number moved (the ids that moved with it: followMoves): the users and devices that moved are noted anew under their numbers. The others keep
 * their lines: noted anew, an entry as it is here would win over what another device changed on it meanwhile (5.1.8).
 * `all`: a join – the lines of the company this PC had alone go.
 */
export function renumber(core: DeviceSync, moved: Renumbered, all = false): void {
  if (!moved.users.length && !moved.devices.length && !moved.ids.length) return;
  core.s.db.tx(() => {
    if (all && (moved.users.length || moved.devices.length)) core.s.db.run("DELETE FROM feed WHERE kind IN ('users', 'devices')");
    else for (const kind of ['users', 'devices'] as const) for (const n of new Set(moved[kind].flat())) core.s.db.run('DELETE FROM feed WHERE kind = ? AND id = ?', [kind, String(n)]);
  });
  core.notices.answers.renamed(moved.ids);
  // a number that an entry left can be another's now: that one's line comes from the device that has it
  const here = { users: core.numbers.users(), devices: core.numbers.devices({ withRemoved: true }) };
  for (const kind of ['users', 'devices'] as const) {
    for (const n of all ? here[kind].map((entry) => entry.n) : moved[kind].map(([, to]) => to)) void core.touch(kind, String(n));
  }
  core.s.log.info('sync renumbered', { users: moved.users, devices: moved.devices, ids: moved.ids.length });
}
