// The version-vector sync (identity-sync §3.5, P6; the owner's design 29.11.2026): one mechanism for every unit.
// - A local change (a service event a kind names) whose state changed takes this device's next stamp `u.d.c`
//   (numbers.next) and goes at once – gathered for FLUSH_MS, each unit once in its latest state – to every linked device
//   whose user may have it (access.ts), in one ordered queue per device.
// - At link-up both sides send their vectors ('sync.have'); each sends the units whose newest change the other's vector
//   does not cover, kind by kind in the fixed order (users, devices, the tables in reference order, read marks), and last
//   its claim – its vector as it stood when the selection began. The receiver raises its own vector by the claim
//   (apply.ts), so "from u.d I have everything up to c" stays true: a batch cut by a crash or a lost link raises nothing,
//   and the next link-up sends again from the vector (an equal version is skipped). A kind with more than a leaf of units
//   from before the sync goes by digests of key ranges first on a whole link (digest.ts): what the other holds the same
//   stays here, only the rest's states travel – company-2's first link-up after the update moves 0.7 MB instead of 690.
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
import { againIn, PACE, type Pace } from '../../../shared/flow/again.ts';
import { DevicesRepo } from '../repo.ts';
import { linkOf, selfId } from './home.ts';
import { claimable, mayHave, reached, shapeOut, whole, windowed, type Self } from './access.ts';
import { hashOf, PAGE, Units, type Indexed, type Range } from './units.ts';
import { LEAF, reconcile } from './digest.ts';
import { covers, deviceOfSource, only, Vectors, type Vector } from './vector.ts';
import { sourceOf } from '../../../shared/stamp.ts';
import { chunks, type Kind, type Peer, type State, type Wire } from './kinds/kind.ts';
import { attachBackfill, backfill, backfillHomes, backfillRecords } from './backfill.ts';
import { Gossip } from './gossip.ts';
import { changed, stampExisting, stampLater, stampNow, unitOf } from './local.ts';
import { takeLists } from './lists.ts';
import { LINKED_NS } from './health.ts';
import { KvRepo } from '../../store/kv.ts';

export { SEEN_METHOD, TELL_MS } from './gossip.ts';

/** How long local changes gather before they go (one call per device, each unit once in its latest state). */
export const FLUSH_MS = 300;
/** Rounds of sending failed units again on one link (retry) before its next link-up brings them. */
export const RETRIES = 5;

export const HAVE_METHOD = 'sync.have';
export const UNITS_METHOD = 'sync.units';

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
  /** Units it could not apply (kind/key), sent again after a pause (retry); how often on this link so far. */
  again: Set<string>;
  tries: number;
  retrying?: boolean;
}

const errorText = (error: unknown) => String((error as Error)?.message ?? error);

/** `retry`: the pace of sending failed units again (tests make it quick). */
export interface EngineOptions { flushMs?: number; tellMs?: number; retry?: Pace }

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
  /** What another company sent, kept here under this device's stamp (kind/key → that stamp and the sender): its link-up never sends it back. */
  readonly fromAbroad = new Map<string, { v: string; peer: string }>();
  /** Counts the renumberings (lists.ts): a link-up that saw one look at its numbers again. */
  epoch = 0;
  /** Passing the vectors on (gossip.ts). */
  readonly gossip: Gossip;
  /** The first stamping (attach): what arrives waits for it, so every unit here has its version before another's is compared. */
  stamped: Promise<void> = Promise.resolve();
  private stamping = false;
  private readonly flushMs: number;
  private readonly retryPace: Pace;
  private flushing?: ReturnType<typeof setTimeout>;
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
    this.retryPace = options.retry ?? PACE.send;
    this.gossip = new Gossip(this, options.tellMs);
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
    const record = new DevicesRepo(this.s.db).get(id);
    const device = record?.publicKey ? this.numbers.deviceByKey(record.publicKey) : undefined;
    if (!device || device.removedAt !== undefined) return undefined;
    const link = linkOf(record);
    // Another company's device (an employee's link – P5 left it one): the person it belongs to here, or – on the member's side – the company.
    if (link?.kind === 'employer') return { id, device, user: { n: 0, kind: 'human', name: 'the company', role: 'ceo', ref: 'owner', status: 'active' }, foreign: true, asMember: true };
    const user = link?.kind === 'employee' ? this.numbers.userOf(link.personId) ?? this.numbers.user(device.user) : this.numbers.user(device.user);
    if (!user || user.status === 'removed') return undefined;
    return link?.kind === 'employee' ? { id, device, user, foreign: true } : { id, device, user };
  }

  /** This device as it stands toward `peer`: the member's side of a link to the company is a member there. */
  toward(self: Self, peer: Peer): Self { return peer.asMember ? { ...self, user: { ...self.user, role: 'member' } } : self; }

  /** Where what this device holds of `peer`'s changes is kept: its own vector – or, for another company's device, a vector of that company's stamps of its own (key -n). */
  holdsOf(peer: Peer, self: Self): number { return peer.foreign ? -peer.device.n : self.device.n; }

  /** This device's own vector. */
  own(self = this.self()): Vector { return self ? this.vectors.of(self.device.n) : {}; }

  // ---------------------------------------------------------------- local changes

  /** Stamps what was not stamped yet, listens to every kind's events; returns the off switch. */
  attach(): () => void {
    this.stamping = true; // what was here before the sync (local.ts: the kinds read per key now, a kind with many in the background)
    this.stamped = stampExisting(this, () => { this.stamping = false; }); // done at once when nothing goes in bulk: no link-up waits then
    void this.stampLater();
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

  /** The keychain kinds' first stamping (local.ts); `look` false: the files are not looked at again first. */
  stampLater(look = true): Promise<void> { return stampLater(this, look); }
  /** A local change of a unit (a service event): stamped and on its way when its state changed (local.ts). */
  changed(kindName: string, key: string, gone = false): void { changed(this, kindName, key, gone); }
  /** One unit as it travels, stamped first when it never was (a media tab of another device takes a stored file's row along, paths.ts). */
  unitOf(kindName: string, key: string): Promise<Wire | undefined> { return unitOf(this, kindName, key); }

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
    return only(this.own(self), claimable(this.toward(self, link.peer), link.peer));
  }

  // ---------------------------------------------------------------- links

  /** A device's link came up (again: a swap) – its link-up runs from the vectors; `look` false: back soon (back-soon.ts). */
  online(id: string, look = true): void {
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
    const link: Link = { peer, alive: true, steady: false, theirs: {}, pending: new Map(), pushed: new Map(), chain: Promise.resolve(), ready, settle, again: new Set(), tries: 0 };
    this.links.set(id, link);
    void this.linkUp(link, self, look);
  }

  /** A device's link went: its queue ends (what it lacks goes at its next link-up). */
  offline(id: string): void {
    const link = this.links.get(id);
    if (link) { link.alive = false; link.settle(false); }
    this.links.delete(id);
  }

  /** Whether `id`'s link-up is complete and its link up. */
  steady(id: string): boolean { return Boolean(this.links.get(id)?.steady); }

  private async linkUp(link: Link, first: Self, look: boolean): Promise<void> {
    let self = first;
    try {
      // What counts as history for a device that never synced (read there, waking nobody): what was here before the sync (at
      // 0) and what this device held as the link-up began, before anything waits.
      let start = this.own(self);
      if (this.stamping) await this.stamped; // the first start's stamping: what was here before the sync belongs to this link-up
      stampNow(this); // a row written without its event since (a repair, an import) travels too
      // What this link-up covers – the claim it ends with: this device's vector now.
      let before = this.own(self);
      let claim = only(before, claimable(this.toward(self, link.peer), link.peer));
      const stamping = this.stampLater(look); // the kinds read through the keychain (secrets): after the snapshot, before their pages
      // The numbers lists first, one company only (lists.ts); a number that moved here moved our stamps too: look again.
      const epoch = this.epoch;
      if (!link.peer.foreign) await this.enqueue(link, () => takeLists(this, link));
      if (this.epoch !== epoch) { // here or by the other side's call
        self = this.self() ?? self;
        link.peer = this.peer(link.peer.id) ?? link.peer;
        start = before = this.own(self);
        claim = only(before, claimable(this.toward(self, link.peer), link.peer));
      }
      const have = link.peer.foreign ? { seen: this.vectors.of(this.holdsOf(link.peer, self)) } : { seen: this.own(self), all: this.vectors.all() };
      const answer = await this.enqueue(link, async () => (await this.s.devices.call(link.peer.id, HAVE_METHOD, have)) as { seen?: unknown; all?: unknown });
      this.gossip.heard(link, answer);
      this.gossip.merge(answer?.all, self);
      await stamping;
      const fresh = Object.keys(link.theirs).every((source) => deviceOfSource(source) === link.peer.device.n);
      const pairedAt = new DevicesRepo(this.s.db).get(link.peer.id)?.pairedAt ?? Infinity;
      const history = (unit: Indexed) => fresh && unit.at <= pairedAt && (unit.at === 0 || covers(start, unit.v));
      for (const kind of this.order) {
        const first = link.alive ? this.units.lacking(kind, link.theirs) : [];
        const send = (range?: Range, keys?: ReadonlySet<string>) => this.sendLacking(link, self, kind, history, range?.lo || range?.hi ? range : undefined, keys);
        // More than a leaf of what was here before the sync: the other may hold it already – digests before states (digest.ts).
        if (first.length > LEAF && first[LEAF].at === 0 && whole(self, link.peer)) await reconcile(this, link, kind, send);
        else if (first.length) await send();
      }
      await this.enqueue(link, () => this.post(link, self, [], claim));
      link.steady = true;
      link.pushed.clear();
      link.settle(true);
      this.tries.delete(link.peer.id);
      this.s.log.info('linked device caught up', { peer: link.peer.id, device: link.peer.device.n });
      if (!link.peer.foreign) new KvRepo(this.s.db).set(LINKED_NS, String(link.peer.device.n), this.s.clock.now(), this.s.clock.now()); // STATUS.md: its last complete link-up (health.ts)
      this.onSteady?.(link.peer.id);
      this.flush(); // what gathered meanwhile goes now, with a claim
      backfill(this, link, undefined, fresh); // a member's chats it may lack from before it was in them (a fresh device just got them all)
      backfillRecords(this, link); // and the records of agents the company moved there
      backfillHomes(this, link); // and an agent's home project and sign-ins to a device that became one of its homes
    } catch (error) {
      if (link.alive || this.links.get(link.peer.id) === link) this.s.log.info('link-up not complete', { peer: link.peer.id, error: errorText(error) });
      this.broke(link, error); // whatever stopped it (a failed call or a fault here): this link is done, the next starts from the vectors
      link.settle(false);
    }
  }

  /** The units of `kind` (in `range`, of `keys`) `link`'s vector lacks, page by page – but what went live already or is another company's own change kept here. */
  private async sendLacking(link: Link, self: Self, kind: string, history: (unit: Indexed) => boolean, range?: Range, keys?: ReadonlySet<string>): Promise<void> {
    for (let after: Indexed | undefined; link.alive;) {
      const page = this.units.lacking(kind, link.theirs, after, PAGE, range);
      if (!page.length) break;
      after = page[page.length - 1];
      const picked = page.filter((unit) => {
        if (keys && !keys.has(unit.key)) return false; // the other holds it the same (digest.ts)
        const key = `${unit.kind}/${unit.key}`;
        if (link.pushed.get(key) === unit.v) return false; // it went live already
        const abroad = this.fromAbroad.get(key);
        if (abroad?.v === unit.v && abroad.peer === link.peer.id) return false; // that company's own change, kept here
        if (link.pending.get(key)?.v === unit.v) link.pending.delete(key); // it goes with this page, not again with the next push
        return true;
      });
      const wires = (await Promise.all(picked.map((unit) => this.wireOf(unit, self, history(unit))))).flat();
      if (wires.length) await this.enqueue(link, () => this.post(link, self, wires));
    }
  }

  /** A unit of the index as it goes in a link-up (none when its state is not here; a state changed without its event is stamped anew). */
  private async wireOf(unit: Indexed, self: Self, first: boolean): Promise<Wire[]> {
    if (windowed(self.device) && deviceOfSource(sourceOf(unit.v) ?? '') !== self.device.n) return []; // a phone forwards only its own entries
    const kind = this.kinds.get(unit.kind);
    if (!kind) return [];
    let state: State | null;
    try { state = unit.gone && !kind.removal ? null : (await kind.read(unit.key)) ?? null; } catch (error) { this.s.log.warn('sync unit not read', { kind: unit.kind, key: unit.key, error: errorText(error) }); return []; } // a removal with its state goes with it (Kind.removal)
    if (!unit.gone && !state) return [];
    if (state && hashOf(kind.compared ? kind.compared(state) : state) !== unit.h) { this.changed(unit.kind, unit.key); return []; } // goes live, stamped
    return [{ k: unit.kind, id: unit.key, v: unit.v, at: unit.at, s: state, ...(first ? { f: 1 as const } : {}) }];
  }

  /** Sends units (in calls of at most MAX_CALL characters) and the claim with the last; each answer is a receipt. */
  private async post(link: Link, self: Self, wires: Wire[], claim?: Vector): Promise<void> {
    const as = this.toward(self, link.peer);
    const out = wires.filter((wire) => mayHave(this.s, wire, as, link.peer)).map((wire) => shapeOut(this.s, wire, as, link.peer));
    const calls = chunks(out);
    if (!calls.length && claim) calls.push([]);
    for (let index = 0; index < calls.length; index++) {
      const last = index === calls.length - 1;
      const answer = await this.s.devices.call(link.peer.id, UNITS_METHOD, { units: calls[index], ...(last && claim ? { seen: claim } : {}) });
      this.gossip.heard(link, answer as { seen?: unknown; failed?: unknown });
    }
    if (claim) link.claimed = JSON.stringify(claim);
    if (!link.steady) for (const wire of wires) link.pushed.set(`${wire.k}/${wire.id}`, wire.v);
    if (out.length) reached(this.s, out, as, link.peer);
  }

  /** Units for `link` now, after what is queued for it (no claim: a backfill, backfill.ts); false when they did not arrive. */
  async send(link: Link, wires: Wire[]): Promise<boolean> {
    const self = this.self();
    if (!self || !link.alive || !wires.length) return Boolean(self && link.alive);
    try { await this.enqueue(link, () => this.post(link, self, wires)); return true; } catch { return false; }
  }

  /**
   * Units `link`'s device answered as failed (a pull that did not work, a reference not there yet) go to it again after a
   * pause (againIn, PACE.send), with the claim of that moment – at most RETRIES rounds per link; after that its next
   * link-up brings them (no rhythm).
   */
  retry(link: Link, failed: readonly unknown[]): void {
    for (const item of failed) {
      const unit = item as { k?: unknown; id?: unknown };
      if (typeof unit?.k === 'string' && typeof unit.id === 'string') link.again.add(`${unit.k}/${unit.id}`);
    }
    if (link.tries >= RETRIES || link.again.size === 0 || link.retrying) return;
    link.retrying = true;
    link.tries++;
    const timer = setTimeout(() => {
      link.retrying = false;
      const keys = [...link.again];
      link.again.clear();
      const self = this.self();
      if (!link.alive || !self) return;
      void (async () => {
        const wires = (await Promise.all(keys.map((key) => {
          const at = key.indexOf('/');
          const [kind, id] = [key.slice(0, at), key.slice(at + 1)];
          const version = this.units.get(kind, id);
          return version ? this.wireOf({ kind, key: id, ...version }, self, false) : Promise.resolve([]);
        }))).flat();
        if (wires.length) await this.enqueue(link, () => this.post(link, self, wires, link.steady ? this.claimFor(link, self) : undefined));
      })().catch(() => undefined);
    }, againIn(link.tries, this.retryPace));
    (timer as { unref?: () => void }).unref?.();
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

  /** A call to `link`'s device after what is queued for it (vectors passed on, gossip.ts). */
  call(link: Link, method: string, params: unknown): Promise<unknown> {
    return this.enqueue(link, () => this.s.devices.call(link.peer.id, method, params));
  }

  stop(): void {
    if (this.flushing) clearTimeout(this.flushing);
    this.gossip.stop();
    for (const link of this.links.values()) { link.alive = false; link.settle(false); }
    this.links.clear();
  }
}
