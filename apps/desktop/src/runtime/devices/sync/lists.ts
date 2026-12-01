// The numbers lists first (identity-sync §3.1/§3.5, P6 with P4's door): every link-up between two devices of one company
// begins with both users and devices lists ('sync.lists', before 'sync.have'), and each side takes the other's through the
// numbers island (numbers.take – one merge rule on both sides: of two entries with one number the earlier keeps it, the
// other moves to the next free number and every stamp of it is rewritten). Only then are stamps compared, so two devices
// that both started as number 1 never meet two different things under one id. A number that moved moves in the sync's own
// tables too: the units' versions (`v`, its source), the users and devices units' keys, the rows whose id moved, and the
// vectors (their device and their sources). Another company's device (an employee's link – P5 left it one) exchanges no lists –
// 'human' and the numbers there mean other people.
// Owns: the lists exchange and renaming the sync's tables after a move. Never: merges lists (runtime/numbers).

import { WorkforceError } from '../../../shared/errors.ts';
import type { Renumbered, UserEntry, DeviceEntry } from '../../numbers/types.ts';
import type { Link, SyncEngine } from './engine.ts';

export const LISTS_METHOD = 'sync.lists';

const listsOf = (engine: SyncEngine) => ({ users: engine.numbers.users(), devices: engine.numbers.devices({ withRemoved: true }) });

function listsIn(value: unknown): { users: UserEntry[]; devices: DeviceEntry[] } {
  const lists = (value ?? {}) as { users?: unknown; devices?: unknown };
  const users = Array.isArray(lists.users) ? lists.users.filter((user): user is UserEntry => Boolean(user) && Number.isSafeInteger((user as UserEntry).n) && typeof (user as UserEntry).ref === 'string') : [];
  const devices = Array.isArray(lists.devices) ? lists.devices.filter((device): device is DeviceEntry => Boolean(device) && Number.isSafeInteger((device as DeviceEntry).n)) : [];
  return { users, devices };
}

/** This side of a link-up's first step: send my lists, take the other's answer (a move counts in engine.epoch). */
export async function takeLists(engine: SyncEngine, link: Link): Promise<void> {
  const answer = await engine.s.devices.call(link.peer.id, LISTS_METHOD, listsOf(engine));
  renumber(engine, engine.numbers.take(listsIn(answer)));
}

/** 'sync.lists' from a device of this company: its lists taken here, mine answered. */
export function receiveLists(engine: SyncEngine, params: unknown, id: string): { users: UserEntry[]; devices: DeviceEntry[] } {
  const peer = engine.peer(id);
  if (!peer || peer.foreign) throw new WorkforceError('forbidden', 'Only a device of this company exchanges the numbers lists.');
  renumber(engine, engine.numbers.take(listsIn(params)));
  return listsOf(engine);
}

/** Renames the sync's own versions, keys and vectors after users or devices moved (numbers.take / put reported it). */
export function renumber(engine: SyncEngine, moved: Renumbered): void {
  const users = new Map(moved.users);
  const devices = new Map(moved.devices);
  const db = engine.s.db;
  if (!users.size && !devices.size && !moved.ids.length) return;
  engine.epoch++;
  const source = (src: string) => { const [u, d] = src.split('.').map(Number); return `${users.get(u) ?? u}.${devices.get(d) ?? d}`; };
  db.tx(() => {
    for (const [from, to] of moved.ids) db.run('UPDATE OR IGNORE sync_units SET key = ? WHERE key = ? AND kind NOT IN (\'users\', \'devices\')', [to, from]);
    const units = db.all<{ kind: string; key: string; v: string; src: string; c: number; at: number; gone: number; h: string }>('SELECT * FROM sync_units');
    const touched = units.filter((unit) => source(unit.src) !== unit.src || (unit.kind === 'users' && users.has(Number(unit.key))) || (unit.kind === 'devices' && devices.has(Number(unit.key))));
    for (const unit of touched) db.run('DELETE FROM sync_units WHERE kind = ? AND key = ?', [unit.kind, unit.key]);
    for (const unit of touched) {
      const key = unit.kind === 'users' ? String(users.get(Number(unit.key)) ?? unit.key) : unit.kind === 'devices' ? String(devices.get(Number(unit.key)) ?? unit.key) : unit.key;
      const src = source(unit.src);
      db.run('INSERT OR REPLACE INTO sync_units (kind, key, v, src, c, at, gone, h) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [unit.kind, key, `${src}.${unit.c}`, src, unit.c, unit.at, unit.gone, unit.h]);
    }
    const seen = db.all<{ device: number; src: string; c: number }>('SELECT device, src, c FROM sync_seen');
    const moving = seen.filter((row) => devices.has(Number(row.device)) || source(row.src) !== row.src);
    for (const row of moving) db.run('DELETE FROM sync_seen WHERE device = ? AND src = ?', [row.device, row.src]);
    for (const row of moving) {
      const device = Number(row.device) < 0 ? Number(row.device) : devices.get(Number(row.device)) ?? Number(row.device);
      db.run('INSERT INTO sync_seen (device, src, c) VALUES (?, ?, ?) ON CONFLICT(device, src) DO UPDATE SET c = MAX(c, excluded.c)', [device, Number(row.device) < 0 ? row.src : source(row.src), row.c]);
    }
  });
  engine.s.log.info('sync renumbered', { users: moved.users, devices: moved.devices, ids: moved.ids.length });
}
