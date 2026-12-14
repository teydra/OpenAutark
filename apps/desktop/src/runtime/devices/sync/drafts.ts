// The compatibility view of the sync: draft rows (including their removals) and files first named by them stay out of an
// older peer's units, index offers and claims. A capable relay can receive a file before its task, so the file carries a
// private marker on the wire and the relay remembers it before forwarding. Only a non-draft reference releases a file.
// Owns: this local index of private keys. Never: decides a peer's other access or stamps the shared state.

import { HUMAN_ID } from '../../../shared/ids.ts';
import { hasSharedFileReference } from '../../files/references.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { KvRepo } from '../../store/kv.ts';
import type { Wire } from './kinds/kind.ts';
import { filesIn } from './kinds/rows.ts';
import { TABLE } from './tables.ts';
import type { Vector } from './vector.ts';

const NS = 'sync.draft-private';
const tracked = (k: string) => k === 'tasks' || k === 'files';
const namespace = (kind: string) => NS + '.' + kind;

/** A positive answer from this link's sync.have; absence (including an old answer without caps) is not support. */
export const knowsDrafts = (caps: unknown): boolean => (caps as { draftLines?: unknown } | undefined)?.draftLines === true;

export class DraftGate {
  private readonly kv: KvRepo;

  private readonly s: RuntimeServices;

  constructor(s: RuntimeServices) { this.s = s; this.kv = new KvRepo(s.db); }

  private hold(k: string, id: string, local: boolean): void {
    // A person's RPC upload on someone else's host is not that host user's file. Legacy boolean markers
    // have no writer; refresh upgrades them only from an actual draft row.
    const audience = local ? 'local' : 'remote';
    const old = this.kv.get<unknown>(namespace(k), id);
    if (old === audience || old === 'remote') return;
    if (k === 'files' && hasSharedFileReference(this.s.db, id)) return;
    this.kv.set(namespace(k), id, audience, this.s.clock.now());
  }

  /** A draft upload's hash is known before it gets a files row (tasks.addLine can come in a later call). */
  holdFile(file: string, local = true): void { this.hold('files', file, local); }

  local(kind: string, key: string): boolean { return this.kv.get(namespace(kind), key) === 'local'; }

  /** Existing or restored draft rows can predate our sync index, and a link-up can find writes without an event. */
  refresh(): void {
    for (const row of this.s.db.all<{ id: string; created_by: string }>("SELECT * FROM tasks WHERE status = 'draft'")) {
      this.note({ k: 'tasks', id: row.id, s: row });
    }
  }

  /** Record protection before sending or relaying. Return files a public reference just made available. */
  note(wire: Pick<Wire, 'k' | 'id' | 's' | 'd'>): string[] {
    if (wire.k === 'tasks' && wire.s?.status === 'draft') {
      const local = wire.s.created_by === HUMAN_ID;
      this.hold('tasks', wire.id, local);
      for (const file of filesIn(wire.s)) this.hold('files', file, local);
      return [];
    }
    if (tracked(wire.k) && wire.d === 1 && (wire.k === 'files' || wire.s === null)) this.hold(wire.k, wire.id, true);
    if (!wire.s || wire.k === 'files' || (wire.k !== 'settings' && !TABLE.has(wire.k))) return [];
    if (wire.k === 'tasks') this.kv.delete(namespace('tasks'), wire.id); // Send replaces the draft
    return filesIn(wire.s).filter((file) => this.kv.delete(namespace('files'), file));
  }

  has(kind: string, key: string): boolean { return tracked(kind) && this.kv.has(namespace(kind), key); }

  keys(kind: string): Set<string> {
    return new Set(tracked(kind) ? this.kv.list(namespace(kind)).map(({ key }) => key) : []);
  }

  /** Claims to older peers must not count a held-back unit as delivered (also when its state was never offered). */
  cut(claim: Vector, allowLocal = false): Vector {
    const out = { ...claim };
    const held = this.s.db.all<{ src: string; c: number }>(
      `SELECT u.src, MIN(u.c) AS c FROM kv p JOIN sync_units u
         ON u.kind = CASE p.ns WHEN ?1 THEN 'tasks' ELSE 'files' END AND u.key = p.key
         WHERE p.ns IN (?1, ?2) AND (?3 = 0 OR p.value <> '"local"') GROUP BY u.src`,
      [namespace('tasks'), namespace('files'), Number(allowLocal)],
    );
    for (const { src, c } of held) if (src in out) out[src] = Math.min(out[src], c - 1);
    return out;
  }
}
