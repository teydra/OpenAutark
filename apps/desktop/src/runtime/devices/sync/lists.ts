// The numbers lists first (identity-sync §3.1/§3.5, P6 with P4's door): every link-up between two devices of the company
// begins with both users and devices lists ('sync.lists', before 'sync.have'), and each side takes the other's through the
// numbers island (numbers.take – one merge rule on both sides: of two entries with one number the earlier keeps it, the
// other moves to the next free number and every stamp of it is rewritten). Only then are stamps compared, so two devices
// that both started as number 1 never meet two different things under one id. A number that moved moves in the sync's own
// tables too: the units' versions (`v`, its source), the users and devices units' keys, the rows whose id moved, and the
// vectors (their device and their sources). One company (02.12.2026): every link exchanges them – a member's device too;
// what a member's device says of users it may not decide is taken as a member (§3.2: roles come from a CEO user). An
// employee's PC from before is placed in the company's lists here instead (switch.ts): the answer carries its numbers,
// and it joins them (numbers.join). After every exchange each device row's relation follows the lists (engine.onLists),
// and a device whose own link to the caller is down links back at once (linkBack).
// Owns: the lists exchange, carrying out a switch and renaming the sync's tables after a move. Never: merges lists
// (runtime/numbers) or decides who may place whom (switch.ts).

import { WorkforceError } from '../../../shared/errors.ts';
import type { Renumbered, UserEntry, DeviceEntry } from '../../numbers/types.ts';
import type { Link, SyncEngine } from './engine.ts';
import { isJoin, joinFor, listsOf, mayJoin, type Join, type Lists } from './switch.ts';
import { watchListsHops } from '../phones/page-state.ts';

export const LISTS_METHOD = 'sync.lists';

/** Lists as they came; `member`: they came from a member's device – a user it adds is a member (only a CEO user's device gives roles). */
function listsIn(value: unknown, member = false): Lists {
  const lists = (value ?? {}) as { users?: unknown; devices?: unknown };
  const users = (Array.isArray(lists.users) ? lists.users.filter((user): user is UserEntry => Boolean(user) && Number.isSafeInteger((user as UserEntry).n) && typeof (user as UserEntry).ref === 'string') : [])
    .map((user) => (member && user.role === 'ceo' ? { ...user, role: 'member' as const } : user));
  const devices = Array.isArray(lists.devices) ? lists.devices.filter((device): device is DeviceEntry => Boolean(device) && Number.isSafeInteger((device as DeviceEntry).n)) : [];
  return { users, devices };
}

/** This side of a link-up's first step: send my lists, take the other's answer – or the join it placed this device with (a move counts in engine.epoch). */
export async function takeLists(engine: SyncEngine, link: Link): Promise<void> {
  const trace = link.trace;
  const lists: Link['lists'] = trace ? (link.lists = { at: engine.s.clock.now(), cancel: new AbortController() }) : undefined;
  const signal = lists?.cancel.signal;
  // The phone's hops for this call: the page generation it went to, and whether the page itself got it (link-retry.ts).
  const unwatch = signal && watchListsHops(signal, (hop, state) => {
    if (hop === 'page') lists!.page = true; else lists!.posted = state.gen;
    trace?.phase(hop, state);
  });
  trace?.phase('lists');
  try { await exchangeLists(engine, link, signal); }
  finally { unwatch?.(); if (link.lists === lists) link.lists = undefined; }
}

async function exchangeLists(engine: SyncEngine, link: Link, signal?: AbortSignal): Promise<void> {
  const answer = await engine.s.devices.call(link.peer.id, LISTS_METHOD, listsOf(engine), signal);
  signal?.throwIfAborted(); // a late answer from the replaced call must not change the numbers
  if (isJoin(answer)) { // it takes this device for a PC from before: placed when it may place it, never merged
    if (joined(engine, link.peer.id, answer)) return;
    throw new WorkforceError('forbidden', 'That device placed this one in the company, but it may not place this device.');
  }
  renumber(engine, engine.numbers.take(listsIn(answer, link.peer.user.role !== 'ceo')));
  engine.onLists?.();
}

/** 'sync.lists' from a device of this company: its lists taken here, mine answered – or, for a PC from before, its place in mine (switch.ts). */
export function receiveLists(engine: SyncEngine, params: unknown, id: string): Lists | Join {
  const peer = engine.peer(id);
  if (!peer) throw new WorkforceError('forbidden', 'Only a device of this company exchanges the numbers lists.');
  const theirs = listsIn(params, peer.user.role !== 'ceo');
  const join = joinFor(engine, theirs, id);
  if (join) { engine.s.log.info('a PC from before is placed in the company', { peer: id, user: join.me.user, device: join.me.device }); return join; }
  renumber(engine, engine.numbers.take(theirs));
  engine.onLists?.();
  linkBack(engine, id);
  return listsOf(engine);
}

/**
 * The other device's link-up reached this one (its lists, once per link-up): when this device's own link to it is down –
 * refused (a PC from before had not switched yet) or broken – it links up now, after this answer, not when its pause ends
 * (PACE.link, up to 30 s): the way is proven, and what changes here would wait for that pause while theirs arrive at once.
 * A link-up of mine still on its way is marked: its refusal may cross this call, and if it breaks it goes again at once
 * (engine.ts broke) – once; a second refusal waits its pause.
 */
function linkBack(engine: SyncEngine, id: string): void {
  const mine = engine.links.get(id);
  if (mine?.alive) { if (!mine.steady) mine.back = true; return; }
  engine.linkRetry.later(id, true, 0);
}

/**
 * The switch from this side, before any link-up with `id` (an employer's PC this device from before has no number for):
 * my lists to it; true when its answer placed this device and it joined.
 */
export async function switchTo(engine: SyncEngine, id: string): Promise<boolean> {
  try {
    const answer = await engine.s.devices.call(id, LISTS_METHOD, listsOf(engine));
    if (isJoin(answer) && joined(engine, id, answer)) return true;
    engine.s.log.info('sync waits: that device did not place this PC in the company yet', { peer: id });
  } catch (error) {
    engine.s.log.info('switch to the company not done', { peer: id, error: String((error as Error)?.message ?? error) });
  }
  return false;
}

/** A join from `id` taken when this device may (switch.ts mayJoin): numbers.join, the sync's own tables renamed with it; true when it did. */
function joined(engine: SyncEngine, id: string, answer: Join): boolean {
  if (!mayJoin(engine, id, answer)) return false;
  const before = engine.numbers.self()!;
  const moved = engine.numbers.join({ users: answer.users, devices: answer.devices }, answer.me);
  // My old versions of the lists' entries were another list's: the company's come with the link-up (lists first). The
  // sync's own versions and vectors follow the numbers – those this device's person made under its old user too.
  engine.s.db.run(`DELETE FROM sync_units WHERE kind IN ('users', 'devices')`);
  const person: Array<[number, number]> = before.user !== answer.me.user ? [[before.user, answer.me.user]] : [];
  renumber(engine, { ...moved, users: [...moved.users.filter(([from]) => from !== before.user), ...person] });
  engine.epoch++;
  engine.onLists?.();
  engine.s.log.info('this PC is a device of the company now', { user: answer.me.user, device: answer.me.device, users: moved.users.length, devices: moved.devices.length, restamped: moved.restamped });
  return true;
}

/** Renames the sync's own versions, keys and vectors after users or devices moved (numbers.take / put / join reported it). */
export function renumber(engine: SyncEngine, moved: Renumbered): void {
  const users = new Map(moved.users);
  const devices = new Map(moved.devices);
  const db = engine.s.db;
  if (!users.size && !devices.size && !moved.ids.length) return;
  engine.epoch++;
  const source = (src: string) => { const [u, d] = src.split('.').map(Number); return `${users.get(u) ?? u}.${devices.get(d) ?? d}`; };
  db.tx(() => {
    for (const [from, to] of moved.ids) db.run('UPDATE OR IGNORE sync_units SET key = ? WHERE key = ? AND kind NOT IN (\'users\', \'devices\')', [to, from]);
    const units = db.all<{ kind: string; key: string; v: string; src: string; c: number; at: number; l: number | null; gone: number; h: string }>('SELECT * FROM sync_units');
    const touched = units.filter((unit) => source(unit.src) !== unit.src || (unit.kind === 'users' && users.has(Number(unit.key))) || (unit.kind === 'devices' && devices.has(Number(unit.key))));
    for (const unit of touched) db.run('DELETE FROM sync_units WHERE kind = ? AND key = ?', [unit.kind, unit.key]);
    for (const unit of touched) {
      const key = unit.kind === 'users' ? String(users.get(Number(unit.key)) ?? unit.key) : unit.kind === 'devices' ? String(devices.get(Number(unit.key)) ?? unit.key) : unit.key;
      const src = source(unit.src);
      db.run('INSERT OR REPLACE INTO sync_units (kind, key, v, src, c, at, l, gone, h) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [unit.kind, key, `${src}.${unit.c}`, src, unit.c, unit.at, unit.l ?? null, unit.gone, unit.h]);
    }
    const seen = db.all<{ device: number; src: string; c: number }>('SELECT device, src, c FROM sync_seen');
    const moving = seen.filter((row) => devices.has(Number(row.device)) || source(row.src) !== row.src);
    for (const row of moving) db.run('DELETE FROM sync_seen WHERE device = ? AND src = ?', [row.device, row.src]);
    for (const row of moving) {
      db.run('INSERT INTO sync_seen (device, src, c) VALUES (?, ?, ?) ON CONFLICT(device, src) DO UPDATE SET c = MAX(c, excluded.c)', [devices.get(Number(row.device)) ?? Number(row.device), source(row.src), row.c]);
    }
  });
  engine.s.log.info('sync renumbered', { users: moved.users, devices: moved.devices, ids: moved.ids.length });
}
