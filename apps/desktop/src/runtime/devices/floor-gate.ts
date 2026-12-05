// The version floor this PC raised (A2A activation gate, Felix #441, 05.12.2026; floor.ts A2A_FLOOR) and who confirmed it (Felix
// review #444). The number is kept in kv per PC and never lowered; it counts as raised only once the store holds it – read back
// after the write. A store that fails keeps the floor in memory (links are held to it), reports that it does not stand, and is
// tried again at the next raise, tell, answer or door check (runtime/a2a/floor.ts). A kv that cannot be read counts as raised to
// this code's own protocol (fail-closed: an older PC then links for its update only) but not as stored.
// A link at or above the raised floor is held – update-only like one below it (floor.ts) – until the other PC answered, on this
// very channel (AES-GCM per frame, so the answer is its own), that it stored a floor at least as high: `device.floor` is told
// first on every link, the answer is its call's result, nothing else counts (not the hello's `p`, not a call of its own). No
// answer in time, a lower or wrong number, an error: still held, asked again later; a link that closed and came back is a new
// channel and starts unconfirmed. And a PC whose own floor is not stored holds all its links.
// Owns: the number, its store, the confirmations per channel and the words about them. Never: dials or closes a link, or
// decides which methods pass (devices/mesh.ts, mesh-methods.ts).

import { WorkforceError } from '../../shared/errors.ts';
import type { Clock, Logger } from '../contracts.ts';
import { A2A_SCHEMA, markA2aData, schemaOf } from '../db/a2a-schema.ts';
import type { Db } from '../db/database.ts';
import { LINK_PROTOCOL } from '../../shared/api/protocol.ts';
import { FLOOR_KV, FLOOR_METHOD, LINK_FLOOR, belowFloor, notConfirmedHere } from './floor.ts';
import type { MeshMethods, LinkKind } from './mesh-methods.ts';
import type { PeerHandler, RpcPeer } from './rpc-peer.ts';
import type { SecureChannel } from './channel.ts';
import type { Timers } from '../schedules/scheduler.ts';

/** How long a told floor waits for its confirmation, and when an unconfirmed link is asked again. */
export const CONFIRM_MS = 30_000;
export const RETRY_MS = 30_000;

/** What the gate needs of the mesh: its live links, and to show a link online or offline (device.upserted follows). */
export interface GateLinks {
  links(): Iterable<[string, RpcPeer]>;
  seen(deviceId: string, status: 'online' | 'offline'): void;
  confirmMs?: number;
}

export class FloorGate {
  private raised = LINK_PROTOCOL; // in memory: what links and calls are held to (an unreadable store: this code's own protocol)
  private stored = 0; // what the store holds, read back (0: nothing)
  private wanted = 0; // what a raise asked the store for
  private readonly confirmed = new WeakMap<SecureChannel, number>();
  private readonly released = new WeakSet<SecureChannel>();
  private readonly pending = new WeakMap<SecureChannel, { floor: number; done: Promise<boolean> }>();
  private readonly db: Db;
  private readonly clock: Clock;
  private readonly log: Logger;
  private readonly timers: Timers;
  private readonly mesh: GateLinks;

  constructor(db: Db, clock: Clock, log: Logger, timers: Timers, mesh: GateLinks) {
    this.db = db; this.clock = clock; this.log = log; this.timers = timers; this.mesh = mesh;
    try {
      const row = db.get<{ value: string }>('SELECT value FROM kv WHERE ns = ? AND key = ?', [FLOOR_KV.ns, FLOOR_KV.key]);
      const read = Number(row?.value ?? LINK_FLOOR);
      if (Number.isInteger(read)) { this.raised = Math.min(Math.max(read, LINK_FLOOR), LINK_PROTOCOL); if (row) this.stored = this.raised; }
    } catch { /* unreadable: raised to this code's protocol, not stored */ }
  }
  /** This PC's version floor now: LINK_FLOOR, or higher once raised. */
  floor(): number { return Math.max(LINK_FLOOR, this.raised); }

  /** Whether this PC's floor stands: none raised, or the store holds it. */
  stands(): boolean { return this.floor() <= LINK_FLOOR || this.stored >= this.floor(); }

  /** Takes the floor up to `floor` (at most this code's own protocol: a higher one would cut its own release off) and asks the store; true when it rose in memory. */
  private raise(floor: number): boolean {
    const want = Math.min(Math.trunc(floor), LINK_PROTOCOL);
    if (want > LINK_FLOOR) this.wanted = Math.max(this.wanted, want);
    const rose = want > this.floor();
    if (rose) this.raised = want;
    this.persist();
    return rose;
  }

  /** Writes what a raise asked for and reads it back; true when the store holds it. A failure is logged and tried again by the next caller. */
  persist(): boolean {
    if (this.stored >= this.wanted) return true;
    try {
      let back = 0;
      this.db.tx(() => { // the floor and the data file's A2A marker (db/a2a-schema.ts) are one write: both stand or neither – the read-back is part of it
        this.db.run('INSERT INTO kv (ns, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (ns, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at', [FLOOR_KV.ns, FLOOR_KV.key, String(this.wanted), this.clock.now()]);
        markA2aData(this.db);
        back = Number(this.db.get<{ value: string }>('SELECT value FROM kv WHERE ns = ? AND key = ?', [FLOOR_KV.ns, FLOOR_KV.key])?.value);
        if (back !== this.wanted || schemaOf(this.db) < A2A_SCHEMA) throw new Error(`the store reads back floor ${String(back)}, schema ${schemaOf(this.db)}`);
      });
      this.stored = back; // after the commit
    } catch (error) {
      this.log.warn('version floor not stored – held in memory, links stay update-only', { floor: this.wanted, error: String((error as Error)?.message ?? error) });
      return false;
    }
    this.release();
    return true;
  }

  /** The other PC is below the floor (an older Autark, or one that names no version). */
  behind(channel: SecureChannel): boolean { return belowFloor(channel.peerVersion, this.floor()); }

  /** A link that is update-only now: the other PC is below the floor, or the floor is raised and it, or this PC, has not stored it as far as this link knows. */
  held(channel: SecureChannel): boolean {
    return this.behind(channel) || (this.floor() > LINK_FLOOR && !(this.stands() && (this.confirmed.get(channel) ?? 0) >= this.floor()));
  }

  /**
   * Raises the floor and goes over the live links (devices/mesh.ts raiseFloor): every link is held at once (`seen` offline) –
   * one below it for good, one at or above it until it confirmed – and the ones at or above are told. Answers the floor
   * that stands: this one once the store holds it, else what the store holds (a caller then serves and makes nothing).
   */
  raiseOver(floor: number, why: string): number {
    if (this.raise(floor)) {
      const updateOnly: string[] = [];
      for (const [deviceId, peer] of this.mesh.links()) {
        if (peer.channel.closed || !this.held(peer.channel)) continue;
        this.released.delete(peer.channel);
        this.mesh.seen(deviceId, 'offline');
        if (this.behind(peer.channel)) updateOnly.push(deviceId); else void this.tell(peer);
      }
      this.log.info('version floor raised', { floor: this.floor(), stored: this.stands(), why, updateOnly });
    }
    return this.stands() ? this.floor() : this.stored;
  }

  /** What a told floor is answered with: this PC raised and stored it (at least that high), or it says so by an error. */
  answer(params: unknown, raise: (floor: number) => number): { ok: true; floor: number } {
    const told = (params as { floor?: unknown } | null)?.floor;
    if (typeof told !== 'number' || !Number.isInteger(told)) throw new WorkforceError('bad_request', 'A version floor is a whole number.');
    const want = Math.min(told, LINK_PROTOCOL);
    if (want <= LINK_FLOOR) return { ok: true, floor: this.floor() };
    raise(told);
    if (!this.persist() || this.stored < want) throw new WorkforceError('unavailable', 'This PC could not store the raised version floor.');
    return { ok: true, floor: this.stored };
  }

  /**
   * Tells a link the floor and waits for its confirmation: the answer to this call, "ok" and a floor at least this one. True
   * then – the link is released (`seen` online). Anything else leaves it held and asks again after RETRY_MS while it lives.
   */
  tell(peer: RpcPeer): Promise<boolean> {
    const channel = peer.channel;
    const floor = this.floor();
    if (floor <= LINK_FLOOR || (this.confirmed.get(channel) ?? 0) >= floor) return Promise.resolve(true);
    const open = this.pending.get(channel);
    if (open && open.floor >= floor) return open.done;
    const entry = { floor, done: Promise.resolve(false) };
    entry.done = (async () => {
      let ok = false;
      try {
        const answer = await peer.call(FLOOR_METHOD, { floor }, { timeoutMs: this.mesh.confirmMs ?? CONFIRM_MS }) as { ok?: unknown; floor?: unknown } | null;
        ok = answer?.ok === true && typeof answer.floor === 'number' && Number.isInteger(answer.floor) && answer.floor >= floor;
        if (!ok) this.log.warn('version floor: the answer does not confirm it', { floor, answered: typeof answer === 'object' ? answer?.floor : typeof answer });
      } catch (error) { this.log.info('version floor: no confirmation', { floor, error: String((error as Error)?.message ?? error) }); }
      if (this.pending.get(channel) === entry) this.pending.delete(channel);
      if (channel.closed) return false;
      if (ok) { this.confirmed.set(channel, Math.max(floor, this.confirmed.get(channel) ?? 0)); this.release(); } else this.timers.set(() => { if (!channel.closed) void this.tell(peer); }, RETRY_MS);
      return ok;
    })();
    this.pending.set(channel, entry);
    return entry.done;
  }

  /** Resolves once the confirmation under way for this link ended (never rejects) – a call that arrives meanwhile waits for it. */
  confirming(channel: SecureChannel): Promise<void> { return (this.pending.get(channel)?.done ?? Promise.resolve(true)).then(() => undefined); }

  /** Shows online every link that is no longer held and was not shown so since it was held. */
  release(): void {
    for (const [deviceId, peer] of this.mesh.links()) {
      if (peer.channel.closed || this.held(peer.channel) || this.released.has(peer.channel)) continue;
      this.released.add(peer.channel);
      this.mesh.seen(deviceId, 'online');
    }
  }

  /**
   * What a link answers for `method`: the registry's rule with this link held or not – a held link reaches only the
   * update-only methods, and `device.floor` (so it can be told and confirm); one below the floor never hears that either.
   */
  incoming(methods: MeshMethods, kind: () => LinkKind, channel: SecureChannel, tooOld: () => Error, selfName: () => string): (method: string) => PeerHandler | undefined {
    return (method) => {
      const behind = this.behind(channel);
      return methods.resolve(method, kind(), behind || (method !== FLOOR_METHOD && this.held(channel)), () => (behind ? tooOld() : notConfirmedHere(selfName())));
    };
  }
}
