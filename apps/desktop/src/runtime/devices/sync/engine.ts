// The version-vector sync (identity-sync §3.5, P6; the owner's design 29.11.2026): one mechanism for every unit.
// - A local change (a service event a kind names) whose state changed takes this device's next stamp `u.d.c`
//   (numbers.next) and goes at once – gathered for FLUSH_MS, each unit once in its latest state – to every linked device
//   whose user may have it (access.ts), in one ordered queue per device.
// - At link-up both sides send their vectors ('sync.have'); each sends the units whose newest change the other's vector
//   does not cover, kind by kind in the fixed order (users, devices, the tables in reference order, read marks), and last
//   its claim – its vector as it stood when the selection began. The receiver raises its own vector by the claim
//   (apply.ts), so "from u.d I have everything up to c" stays true: a batch cut by a crash or a lost link raises nothing,
//   and the next link-up sends again from the vector (an equal version is skipped).
// - Once that claim arrived the link is steady: every later push carries the claim of the moment it was gathered – all
//   changes up to it went into this queue before it, in order.
// - Every answer carries the receiver's vector: the receipt. A device's vector covering a stamp means the change is there
//   (receipts.ts); vectors are passed on ('sync.seen', merged by max) so a device that is not linked here still shows,
//   and tombstones go once every device passed them (tombstones.ts).
// No rhythm, no cursors, no "version changed, start from zero": a link that breaks (a call fails) ends its queue and
// links up again from the vectors (againIn, PACE.link) while the mesh still says it is online.
// Owns: stamping, the links' queues, the link-up, the live push and the vectors' passing. Never: decides access (access.ts),
// writes units (apply.ts, the kinds) or hands out numbers (runtime/numbers).

import type { RuntimeServices } from '../../contracts.ts';
import type { Numbers } from '../../numbers/types.ts';
import { againIn, PACE } from '../../../shared/flow/again.ts';
import { DevicesRepo } from '../repo.ts';
import { selfId } from './home.ts';
import { claimable, mayHave, reached, shapeOut, windowed, type Self } from './access.ts';
import { hashOf, Units, type Indexed } from './units.ts';
import { covers, deviceOfSource, only, vectorOf, Vectors, type Vector } from './vector.ts';
import { sourceOf } from '../../../shared/stamp.ts';
import type { Kind, Peer, Wire } from './kinds/kind.ts';
import '../../../shared/api/methods-receipts.ts'; // the 'sync.seen' event (module augmentation)
import { attachBackfill, backfill } from './backfill.ts';

/** How long local changes gather before they go (one call per device, each unit once in its latest state). */
export const FLUSH_MS = 300;
/** How long changed vectors gather before they are passed on, and tombstones looked at. */
export const TELL_MS = 500;
/** Characters of one call (the channel takes frames up to 8 MiB). */
const MAX_CALL = 1_000_000;

export const HAVE_METHOD = 'sync.have';
export const UNITS_METHOD = 'sync.units';
export const SEEN_METHOD = 'sync.seen';

/** One linked device: its queue (every call to it in order), what it holds as far as known, and whether it is steady. */
export interface Link {
  peer: Peer;
  alive: boolean;
  /** Its link-up's claim reached it: every later push carries a claim. */
  steady: boolean;
  /** Its vector as known here (its link-up and its answers). */
  theirs: Vector;
  /** Changes gathered for its next push, by kind/key (the latest state of each). */
  pending: Map<string, Wire>;
  chain: Promise<unknown>;
  /** The last claim it got (a push with nothing for it sends a claim only when this grew). */
  claimed?: string;
  /** Units pushed live while its link-up runs (kind/key → stamp): the link-up's pages leave them out. */
  pushed: Map<string, string>;
  /** Settles once its link-up is complete (true) or the link broke before (false): what goes after the units waits for it. */
  ready: Promise<boolean>;
  settle(ok: boolean): void;
}

const errorText = (error: unknown) => String((error as Error)?.message ?? error);

/** Splits units into calls of at most MAX_CALL characters. */
function chunks(wires: Wire[]): Wire[][] {
  const out: Wire[][] = [];
  let current: Wire[] = [];
  let size = 0;
  for (const wire of wires) {
    const length = JSON.stringify(wire).length;
    if (current.length && size + length > MAX_CALL) { out.push(current); current = []; size = 0; }
    current.push(wire);
    size += length;
  }
  if (current.length) out.push(current);
  return out;
}

export interface EngineOptions { flushMs?: number; tellMs?: number }

export class SyncEngine {
  readonly s: RuntimeServices;
  readonly numbers: Numbers;
  readonly units: Units;
  readonly vectors: Vectors;
  readonly kinds = new Map<string, Kind>();
  /** The fixed kind order: what a unit names arrives before it. */
  readonly order: string[];
  readonly links = new Map<string, Link>();
  /** Units being written from another device right now: their own events are no local change. */
  readonly quiet = new Set<string>();
  /**
   * Units that arrived and could not be applied here (kind/key → their stamp): no claim raises their source past them
   * until they are here or a newer version is (apply.ts) – so the next link-up brings them again. Memory only: after a
   * restart the vector is still below them.
   */
  readonly holes = new Map<string, string>();
  /** Called when a link became steady (the wakes that wait for that device go then). */
  onSteady?: (peer: string) => void;
  /** Called after the vectors grew (tombstones, receipts). */
  onSeen?: () => void;
  private readonly flushMs: number;
  private readonly tellMs: number;
  private flushing?: ReturnType<typeof setTimeout>;
  private telling?: ReturnType<typeof setTimeout>;
  private readonly tries = new Map<string, number>();
  private warned = false;

  constructor(s: RuntimeServices, numbers: Numbers, kinds: Kind[], options: EngineOptions = {}) {
    this.s = s;
    this.numbers = numbers;
    this.units = new Units(s.db);
    this.vectors = new Vectors(s.db);
    for (const kind of kinds) this.kinds.set(kind.name, kind);
    this.order = kinds.map((kind) => kind.name);
    this.flushMs = options.flushMs ?? FLUSH_MS;
    this.tellMs = options.tellMs ?? TELL_MS;
  }

  // ---------------------------------------------------------------- who is who

  /** This device: its number and user (undefined before numbers gave them). */
  self(): Self | undefined {
    const me = this.numbers.self();
    const device = me ? this.numbers.device(me.device) : undefined;
    const user = me ? this.numbers.user(me.user) : undefined;
    if (!device || !user) {
      if (!this.warned) { this.warned = true; this.s.log.warn('sync waits: this device has no number yet'); }
      return undefined;
    }
    return { id: selfId(this.s.db), device, user };
  }

  /** A linked device by its mesh id: its number (by its key, numbers.deviceByKey) and user; undefined when removed or unknown. */
  peer(id: string): Peer | undefined {
    const key = new DevicesRepo(this.s.db).get(id)?.publicKey;
    const device = key ? this.numbers.deviceByKey(key) : undefined;
    if (!device || device.removedAt !== undefined) return undefined;
    const user = this.numbers.user(device.user);
    return user && user.status !== 'removed' ? { id, device, user } : undefined;
  }

  /** This device's own vector. */
  own(self = this.self()): Vector { return self ? this.vectors.of(self.device.n) : {}; }

  // ---------------------------------------------------------------- local changes

  /** Stamps what was not stamped yet, then listens to every kind's events; returns the off switch. */
  attach(): () => void {
    this.stampExisting();
    const changed = (kind: string, key: string, gone?: boolean) => this.changed(kind, key, gone);
    const offs: Array<() => void> = [];
    for (const kind of this.kinds.values()) {
      for (const [event, gone, field = 'id'] of kind.events ?? []) {
        offs.push(this.s.bus.on(event, (data: unknown) => {
          if ((data as { twinOf?: string } | undefined)?.twinOf) return; // a plan's twin row stays here (accounts/twins.ts)
          const value = (data as Record<string, unknown> | undefined)?.[field];
          for (const key of Array.isArray(value) ? value : [value]) this.changed(kind.name, String(key ?? ''), gone);
        }));
      }
      if (kind.listen) offs.push(kind.listen(changed));
    }
    offs.push(attachBackfill(this)); // a member who joins a chat gets what they lack of it
    return () => { for (const off of offs) off(); };
  }

  /** Stamps what was here before the sync (at 0: any real change wins over it), so it travels like the rest. */
  stampExisting(): void {
    const self = this.self();
    if (!self) return;
    for (const kind of this.kinds.values()) {
      try {
        const keys = kind.keys();
        for (let index = 0; index < keys.length; index += 2000) {
          const missing = this.units.missing(kind.name, keys.slice(index, index + 2000));
          if (!missing.length) continue;
          this.s.db.tx(() => {
            for (const key of missing) {
              const state = kind.read(key);
              if (!state) continue; // it stays here
              const v = this.numbers.next();
              this.units.put(kind.name, key, { v, at: 0, gone: false, h: hashOf(kind.compared ? kind.compared(state) : state) });
              this.vectors.note(self.device.n, v);
            }
          });
        }
      } catch (error) {
        this.s.log.warn('sync units not stamped', { kind: kind.name, error: errorText(error) });
      }
    }
  }

  /** A local change of a unit (a service event): stamped and on its way when its state changed. */
  changed(kindName: string, key: string, gone = false): void {
    if (!key || this.quiet.has(`${kindName}/${key}`)) return;
    const kind = this.kinds.get(kindName);
    const self = kind && this.self();
    if (!kind || !self) return;
    try {
      if (!gone) kind.settle?.(key);
      const state = gone ? undefined : kind.read(key);
      const old = this.units.get(kindName, key);
      if (!gone && !state) {
        // it stays here now (a login kept on this device) or is gone already: one that travelled is gone for the others
        if (!kind.retract || !old || old.gone || !kind.has(key)) return;
        gone = true;
      }
      if (state) for (const along of kind.along?.(state) ?? []) this.changed(along.kind, along.key);
      const h = state ? hashOf(kind.compared ? kind.compared(state) : state) : '';
      if (old ? old.h === h && old.gone === gone : gone) return; // nothing that travels changed (also the echo of a write)
      const v = this.numbers.next();
      const at = Math.max(this.s.clock.now(), (old?.at ?? 0) + 1);
      this.units.put(kindName, key, { v, at, gone, h });
      this.vectors.note(self.device.n, v);
      this.push({ k: kindName, id: key, v, at, s: state ?? null });
    } catch (error) {
      this.s.log.warn('sync change not recorded', { kind: kindName, key, error: errorText(error) });
    }
  }

  /** One unit as it travels, stamped first when it never was (a media tab of another device takes a stored file's row along, paths.ts). */
  unitOf(kindName: string, key: string): Wire | undefined {
    this.changed(kindName, key);
    const version = this.units.get(kindName, key);
    const state = version && !version.gone ? this.kinds.get(kindName)?.read(key) : undefined;
    return version && state ? { k: kindName, id: key, v: version.v, at: version.at, s: state } : undefined;
  }

  /** A change goes to every linked device but `except` (the one it came from) with the next push. */
  push(wire: Wire, except?: string): void {
    for (const link of this.links.values()) {
      if (link.peer.id === except || !link.alive) continue;
      link.pending.set(`${wire.k}/${wire.id}`, wire);
    }
    if (this.flushing) return;
    this.flushing = setTimeout(() => { this.flushing = undefined; this.flush(); }, this.flushMs);
    (this.flushing as { unref?: () => void }).unref?.();
  }

  /** Every gathered change goes now: one push per device, with the claim of this moment once that link is steady. */
  flush(): void {
    const self = this.self();
    if (!self) return;
    for (const link of this.links.values()) {
      if (!link.alive || (!link.pending.size && !link.steady)) continue;
      const wires = this.sorted([...link.pending.values()]);
      link.pending.clear();
      const claim = link.steady ? this.claimFor(link, self) : undefined;
      if (!wires.length && (!claim || JSON.stringify(claim) === link.claimed)) continue;
      void this.enqueue(link, () => this.post(link, self, wires, claim)).catch(() => undefined);
    }
  }

  /** In the fixed kind order (what a unit names first); one kind keeps its order. */
  private sorted(wires: Wire[]): Wire[] {
    const rank = new Map(this.order.map((name, index) => [name, index]));
    return wires.map((wire, index) => ({ wire, index })).sort((a, b) => (rank.get(a.wire.k)! - rank.get(b.wire.k)!) || a.index - b.index).map(({ wire }) => wire);
  }

  /** This device's vector as a claim to `link`: only the sources it may vouch for there (access.ts claimable). */
  private claimFor(link: Link, self: Self): Vector {
    return only(this.own(self), claimable(self, link.peer));
  }

  // ---------------------------------------------------------------- links

  /** A device's link came up (again: a swap) – its link-up runs from the vectors. */
  online(id: string): void {
    const peer = this.peer(id);
    const self = this.self();
    if (!peer || !self || peer.device.n === self.device.n) {
      if (!peer) this.s.log.info('sync skips a device without a number', { peer: id });
      return;
    }
    const before = this.links.get(id);
    if (before) { before.alive = false; before.settle(false); } // its calls in flight end; the new link starts over from the vectors
    let settle: (ok: boolean) => void = () => {};
    const ready = new Promise<boolean>((resolve) => { settle = resolve; });
    const link: Link = { peer, alive: true, steady: false, theirs: {}, pending: new Map(), pushed: new Map(), chain: Promise.resolve(), ready, settle };
    this.links.set(id, link);
    void this.linkUp(link, self);
  }

  /** A device's link went: its queue ends (what it lacks goes at its next link-up). */
  offline(id: string): void {
    const link = this.links.get(id);
    if (link) { link.alive = false; link.settle(false); }
    this.links.delete(id);
  }

  /** Whether `id`'s link-up is complete and its link up. */
  steady(id: string): boolean { return Boolean(this.links.get(id)?.steady); }

  private async linkUp(link: Link, self: Self): Promise<void> {
    try {
      this.stampExisting(); // a row written without its event since (a repair, an import) travels too
      // What this link-up covers: this device's vector as it begins (taken before anything waits) – the claim it ends with,
      // and what counts as history for a device that never synced (it is read there and wakes nobody).
      const before = this.own(self);
      const claim = only(before, claimable(self, link.peer));
      const answer = await this.enqueue(link, async () => (await this.s.devices.call(link.peer.id, HAVE_METHOD, { seen: before, all: this.vectors.all() })) as { seen?: unknown; all?: unknown });
      this.heard(link, answer);
      this.merge(answer?.all, self);
      const fresh = Object.keys(link.theirs).every((source) => deviceOfSource(source) === link.peer.device.n);
      const pairedAt = new DevicesRepo(this.s.db).get(link.peer.id)?.pairedAt ?? Infinity;
      const history = (unit: Indexed) => fresh && unit.at <= pairedAt && covers(before, unit.v);
      for (const kind of this.order) {
        for (let after: Indexed | undefined; link.alive;) {
          const page = this.units.lacking(kind, link.theirs, after);
          if (!page.length) break;
          after = page[page.length - 1];
          const wires = page.filter((unit) => {
            const key = `${unit.kind}/${unit.key}`;
            if (link.pushed.get(key) === unit.v) return false; // it went live already
            if (link.pending.get(key)?.v === unit.v) link.pending.delete(key); // it goes with this page, not again with the next push
            return true;
          }).flatMap((unit) => this.wireOf(unit, self, history(unit)));
          if (wires.length) await this.enqueue(link, () => this.post(link, self, wires));
        }
      }
      await this.enqueue(link, () => this.post(link, self, [], claim));
      link.steady = true;
      link.pushed.clear();
      link.settle(true);
      this.tries.delete(link.peer.id);
      this.s.log.info('linked device caught up', { peer: link.peer.id, device: link.peer.device.n });
      this.onSteady?.(link.peer.id);
      this.flush(); // what gathered meanwhile goes now, with a claim
      backfill(this, link, undefined, fresh); // a member's chats it may lack from before it was in them (a fresh device just got them all)
    } catch (error) {
      if (link.alive || this.links.get(link.peer.id) === link) this.s.log.info('link-up not complete', { peer: link.peer.id, error: errorText(error) });
      this.broke(link, error); // whatever stopped it (a failed call or a fault here): this link is done, the next starts from the vectors
      link.settle(false);
    }
  }

  /** A unit of the index as it goes in a link-up (none when its state is not here; a state changed without its event is stamped anew). */
  private wireOf(unit: Indexed, self: Self, first: boolean): Wire[] {
    if (windowed(self.device) && deviceOfSource(sourceOf(unit.v) ?? '') !== self.device.n) return []; // a phone forwards only its own entries
    const kind = this.kinds.get(unit.kind);
    if (!kind) return [];
    const state = unit.gone ? null : kind.read(unit.key) ?? null;
    if (!unit.gone && !state) return [];
    if (state && hashOf(kind.compared ? kind.compared(state) : state) !== unit.h) { this.changed(unit.kind, unit.key); return []; } // goes live, stamped
    return [{ k: unit.kind, id: unit.key, v: unit.v, at: unit.at, s: state, ...(first ? { f: 1 as const } : {}) }];
  }

  /** Sends units (in calls of at most MAX_CALL characters) and the claim with the last; each answer is a receipt. */
  private async post(link: Link, self: Self, wires: Wire[], claim?: Vector): Promise<void> {
    const out = wires.filter((wire) => mayHave(this.s, wire, self, link.peer)).map((wire) => shapeOut(this.s, wire, self, link.peer));
    const calls = chunks(out);
    if (!calls.length && claim) calls.push([]);
    for (let index = 0; index < calls.length; index++) {
      const last = index === calls.length - 1;
      const answer = await this.s.devices.call(link.peer.id, UNITS_METHOD, { units: calls[index], ...(last && claim ? { seen: claim } : {}) });
      this.heard(link, answer as { seen?: unknown; failed?: unknown });
    }
    if (claim) link.claimed = JSON.stringify(claim);
    if (!link.steady) for (const wire of wires) link.pushed.set(`${wire.k}/${wire.id}`, wire.v);
    if (out.length) reached(this.s, out, self, link.peer);
  }

  /** Units for `link` now, after what is queued for it (no claim: a backfill, backfill.ts); false when they did not arrive. */
  async send(link: Link, wires: Wire[]): Promise<boolean> {
    const self = this.self();
    if (!self || !link.alive || !wires.length) return Boolean(self && link.alive);
    try { await this.enqueue(link, () => this.post(link, self, wires)); return true; } catch { return false; }
  }

  /**
   * A call after `id`'s link-up and everything queued for it (a wake after the rows it names); false when that device is
   * not linked, its link broke first, or the call failed.
   */
  async after(id: string, method: string, params: unknown): Promise<boolean> {
    if (!this.links.get(id)?.alive && this.s.devices.online(id)) this.online(id); // online but not linked (its last call failed): its link-up first
    const link = this.links.get(id);
    if (!link?.alive || !(await link.ready)) return false;
    this.flush(); // what gathered goes before it
    try { await this.enqueue(link, () => this.s.devices.call(id, method, params)); return true; } catch { return false; }
  }

  /** Runs `step` after everything queued for that link; a failure ends the link's queue and links up again later. */
  private enqueue<T>(link: Link, step: () => Promise<T>): Promise<T> {
    const run = link.chain.then(() => {
      if (!link.alive || !this.s.devices.online(link.peer.id)) throw new Error('link gone'); // no dial per step: the next link-up brings the rest
      return step();
    });
    link.chain = run.catch(() => undefined);
    return run.catch((error: unknown) => { this.broke(link, error); throw error; });
  }

  private broke(link: Link, error: unknown): void {
    if (!link.alive) return;
    link.alive = false;
    link.settle(false);
    const id = link.peer.id;
    this.s.log.info('sync link broke', { peer: id, error: errorText(error) });
    if (this.links.get(id) !== link) return;
    this.links.delete(id);
    const tries = (this.tries.get(id) ?? 0) + 1;
    this.tries.set(id, tries);
    const timer = setTimeout(() => { if (!this.links.has(id) && this.s.devices.online(id)) this.online(id); }, againIn(tries, PACE.link));
    (timer as { unref?: () => void }).unref?.();
  }

  // ---------------------------------------------------------------- vectors

  /** An answer of `link`'s device: its vector (the receipt) and what it could not apply. */
  heard(link: Link, answer: { seen?: unknown; failed?: unknown } | undefined): void {
    const seen = vectorOf(answer?.seen);
    for (const [source, counter] of Object.entries(seen)) if ((link.theirs[source] ?? 0) < counter) link.theirs[source] = counter;
    if (this.vectors.raise(link.peer.device.n, seen)) this.seen();
    if (Array.isArray(answer?.failed) && answer.failed.length) this.s.log.warn('sync units not applied there', { peer: link.peer.id, failed: answer.failed.slice(0, 5) });
  }

  /** Vectors passed on by another device (merged by max; this device's own only by claims). */
  merge(all: unknown, self = this.self()): void {
    if (!self || !all || typeof all !== 'object') return;
    let grew = false;
    for (const [device, vector] of Object.entries(all as Record<string, unknown>)) {
      const n = Number(device);
      if (!Number.isSafeInteger(n) || n === self.device.n || !this.numbers.device(n) || this.numbers.device(n)!.removedAt !== undefined) continue;
      grew = this.vectors.raise(n, vectorOf(vector)) || grew;
    }
    if (grew) this.seen();
  }

  /** The vectors grew: the UI hears it (receipts), the steady links get them soon, tombstones are looked at. */
  seen(): void {
    try { this.s.bus.emit('sync.seen', {}); } catch { /* a listener's failure is not the sync's */ }
    if (this.telling) return;
    this.telling = setTimeout(() => {
      this.telling = undefined;
      const all = this.vectors.all();
      for (const link of this.links.values()) if (link.steady && link.alive) void this.enqueue(link, () => this.s.devices.call(link.peer.id, SEEN_METHOD, { all })).catch(() => undefined);
      this.onSeen?.();
    }, this.tellMs);
    (this.telling as { unref?: () => void }).unref?.();
  }

  stop(): void {
    if (this.flushing) clearTimeout(this.flushing);
    if (this.telling) clearTimeout(this.telling);
    for (const link of this.links.values()) { link.alive = false; link.settle(false); }
    this.links.clear();
  }
}
