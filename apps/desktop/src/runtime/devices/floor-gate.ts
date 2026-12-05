// The version floor this PC raised (A2A activation gate, Felix #441, 05.12.2026; floor.ts A2A_FLOOR). Kept in kv per PC and
// never lowered: a PC that raised it once keeps it across starts. A kv that cannot be read counts as raised to this code's
// own protocol (fail-closed: an older PC then links for its update only). A store that fails keeps the floor in memory
// until the app ends – the next start raises again from what the PC holds (runtime/a2a/floor.ts raiseFloorAtStart).
// Owns: the number and its store. Never: links, calls or who is below it (devices/mesh.ts raiseFloor).

import type { Clock, Logger } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { LINK_PROTOCOL } from '../../shared/api/protocol.ts';
import { FLOOR_KV, FLOOR_METHOD, LINK_FLOOR } from './floor.ts';
import type { RpcPeer } from './rpc-peer.ts';

export class FloorGate {
  private raised: number;
  private readonly db: Db;
  private readonly clock: Clock;
  private readonly log: Logger;

  constructor(db: Db, clock: Clock, log: Logger) {
    this.db = db; this.clock = clock; this.log = log;
    try {
      const stored = Number(db.get<{ value: string }>('SELECT value FROM kv WHERE ns = ? AND key = ?', [FLOOR_KV.ns, FLOOR_KV.key])?.value ?? LINK_FLOOR);
      this.raised = Number.isInteger(stored) ? Math.min(Math.max(stored, LINK_FLOOR), LINK_PROTOCOL) : LINK_PROTOCOL;
    } catch { this.raised = LINK_PROTOCOL; }
  }

  /** This PC's version floor now: LINK_FLOOR, or higher once raised. */
  floor(): number { return Math.max(LINK_FLOOR, this.raised); }

  /** Raises the floor to `floor`, at most this code's own protocol (a higher one would cut its own release off); true when it rose. */
  raise(floor: number): boolean {
    const want = Math.min(Math.trunc(floor), LINK_PROTOCOL);
    if (!(want > this.floor())) return false;
    this.raised = want;
    try {
      this.db.run('INSERT INTO kv (ns, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (ns, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at', [FLOOR_KV.ns, FLOOR_KV.key, String(want), this.clock.now()]);
    } catch (error) { this.log.warn('version floor raised in memory only – its store failed', { floor: want, error: String((error as Error)?.message ?? error) }); }
    return true;
  }

  /**
   * Raises the floor and goes over the live links (devices/mesh.ts raiseFloor): one below it now turns update-only at once
   * (`offline`: its status) – its next call is refused both ways –, one at or above it is told first (FLOOR_METHOD), so the
   * PCs this PC syncs with raise theirs before anything sent after. Answers the floor now.
   */
  raiseOver(floor: number, why: string, links: Iterable<[string, RpcPeer]>, below: (peer: RpcPeer) => boolean, offline: (deviceId: string) => void): number {
    if (!this.raise(floor)) return this.floor();
    const updateOnly: string[] = [];
    for (const [deviceId, peer] of links) {
      if (peer.channel.closed) continue;
      if (below(peer)) { updateOnly.push(deviceId); offline(deviceId); } else this.tell(peer);
    }
    this.log.info('version floor raised', { floor: this.floor(), why, updateOnly });
    return this.floor();
  }

  /** Tells a link at or above the floor that it is raised – the link's next frame, before anything sent after it. */
  tell(peer: RpcPeer): void {
    if (this.floor() <= LINK_FLOOR) return;
    void peer.call(FLOOR_METHOD, { floor: this.floor() }, { timeoutMs: 30_000 }).catch(() => undefined); // a lost link links up again and is told then
  }
}
