// A company PC holds a member's personal rows, never as its own. Only the original
// user's PC unwraps them. The normal feed owns the version, retry and deletion.
// Owns: per-user relay files and keys. Never: company work, events or a second feed.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { RuntimeServices } from '../../../contracts.ts';
import { writeAtomic } from '../../../root/text-doc.ts';
import { KvRepo } from '../../../store/kv.ts';
import { hashOf } from '../feed.ts';
import { seatAt } from '../seat.ts';
import type { Kind, Peer, State, Wire } from './kind.ts';

export const personal = (k: string, row: State) => k === 'calendar_events'
  ? row.owner_id === 'human' && row.source_id === 'local'
  : k === 'tasks' && row.private === 1 && row.assignee_kind === 'human' && !row.assignee_id;

/** Work a person has for themselves, made on their own devices: whoever else's device asks, and whatever either's role, it stays with them. */
export const theirOwn = (s: RuntimeServices, { k, id, s: row }: Pick<Wire, 'k' | 'id' | 's'>): boolean =>
  Boolean(row && personal(k, row)) && !new KvRepo(s.db).has('sync.origin', k + '/' + id);

export function areaOut(s: RuntimeServices, wire: Wire, self: Peer, to: Peer): Wire {
  const { k, id, s: row } = wire;
  if (self.user.role !== 'member' || to.user.role !== 'ceo' || to.device.kind !== 'pc' || (k !== 'tasks' && k !== 'calendar_events')) return wire;
  const kv = new KvRepo(s.db);
  const key = k + '/' + id;
  if (row && (!personal(k, row) || kv.has('sync.origin', key))) return wire;
  if (row && !seatAt(s.db, s.clock.now())) return wire; // a company of their own: it stays home, also one that went before
  if (!kv.has('sync.area', key)) {
    if (!row) return wire;
    kv.insert('sync.area', key, true, s.clock.now()); // a later removal has no owner column
  }
  return { ...wire, k: 'area', id: hashOf(self.user.ref) + '/' + key };
}

// Both directions use the same authenticated user, never a user claimed by a row.
export function areaKey(id: string, a: Peer, b: Peer): [string, string] | undefined {
  if (a.device.kind !== 'pc' || b.device.kind !== 'pc' || a.user.role === b.user.role) return;
  const member = a.user.role === 'member' ? a : b;
  const [owner, k, key, extra] = id.split('/');
  if (member.user.status === 'active' && owner === hashOf(member.user.ref) && (k === 'tasks' || k === 'calendar_events') && key && extra === undefined) return [k, key];
}

export function areaIn(s: RuntimeServices, wire: Wire, self: Peer, from: Peer): Wire | undefined {
  const pair = areaKey(wire.id, self, from);
  if (!pair) return;
  const [k, id] = pair;
  if (wire.s && (wire.s.id !== id || !personal(k, wire.s))) return;
  if (self.user.role === 'ceo') return wire;
  new KvRepo(s.db).insert('sync.area', k + '/' + id, true, s.clock.now());
  return { ...wire, k, id };
}

export function areaKind(s: RuntimeServices): Kind {
  // Only hashes become path components. The directory is outside the mirrored data roots.
  const file = (id: string) => join(s.paths.data, 'areas', hashOf(id.split('/')[0]), hashOf(id) + '.json');
  return {
    name: 'area', keys: () => [], has: id => existsSync(file(id)),
    read: id => JSON.parse(readFileSync(file(id), 'utf8')) as State,
    write: (id, state) => writeAtomic(file(id), JSON.stringify(state)),
    drop: id => rmSync(file(id), { force: true }),
    emit: () => {},
  };
}
