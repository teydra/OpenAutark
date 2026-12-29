// 16.1.4: a link on the meeting server's tunnel moves to a straight way as soon as one exists. Live 23.12.2026: a PC dialed
// a device behind a phone network (which nobody can dial) and got the tunnel; it stayed there for 24 minutes, until the
// server's daily limit cut it, although that device could dial the PC all the time.
// - Both sides try, because often only one of them can: beside the running link, the side the tunnel was dialed to first (the
//   other one has just tried everything), then with doubling pauses (PACE.direct). `soon` starts over: the network here
//   changed, the app woke, that PC came online or told other addresses. Two tries never start within SPACE_MS.
// - The move loses nothing. A new straight link proves itself with a ping before it takes over: a dialer is done as soon as
//   it sent its proof, the other side may still refuse. New calls take the new link; the tunnel stays beside it for the
//   calls that run on it, until both sides had time to check the new link and a ping over the tunnel shows that all sent
//   before has arrived – at most DRAIN_MS.
// - A tunnel never takes the place of a straight link that answers. It is held beside it: the other PC may know that the
//   straight one is gone (its keepalive cut it), and then the ping here finds out too.
// - When a straight link ends while a tunnel is still held, the tunnel is the link again, without an offline between.
//   What was sent last over the dead one may be lost, so every link that takes over is said on the bus ('link.up', mesh.ts
//   attach): who catches up when a link comes up does it again. One that lives under HELD_MS counts as flapping, and every
//   flap makes the next pause longer.
// - An older version on the other side knows none of this: it cuts the tunnel as it takes the straight link, and lets a
//   tunnel replace a straight one. Both end with one link here, because what is held steps in or closes with it. So a try
//   waits for a quiet moment of the tunnel (QUIET_MS), when there is little to cut.
// - Of two straight links only the PC with the smaller id closes one; the other end holds both until then (`meet`).
// Owns: which of two links to one PC is used (`meet`: the tie-break too), the tries and their timers, the links held beside
// the one in use, their end, the log lines 'peer direct try' (kinds of ways and reasons; info when it linked or a reason is
// new since the last straight link, else debug) and 'peer link moved' – never an address. Never: dials a PC without a link
// (mesh.ts connect, mesh-retry.ts), or stores anything.

import type { Logger } from '../contracts.ts';
import { againIn, jittered, PACE } from '../../shared/flow/again.ts';
import type { Signer } from '../../shared/link/index.ts';
import type { Timers } from '../flow/timers.ts';
import type { SecureChannel, SocketLike } from './channel.ts';
import { openChannel, type Via, type Ways } from './reach.ts';
import type { RpcPeer } from './rpc-peer.ts';

/** Two links attached this close together count as simultaneous dials (`meet`). */
const RACE_MS = 10_000;
/** How long a straight link may take to answer the ping that proves it. */
export const ALIVE_MS = 10_000;
/** A replaced tunnel stays at least this long: until then both sides know whether the new link answers (ALIVE_MS). */
export const GRACE_MS = 15_000;
/** A second straight link that is silent for this long, while the one in use answers, ended without a word: what waits on it goes on over the other. */
const LOST_MS = 3_000;
/** The longest a replaced tunnel stays for the calls on it: the longest command a colleague runs on a linked PC (one hour). */
export const DRAIN_MS = 60 * 60_000;
/** How long an opened straight socket waits for a moment without a call on the tunnel (the other side gives its handshake 10 s). */
export const QUIET_MS = 3_000;
/** A straight link that ends sooner than this after it came up is flapping. */
export const HELD_MS = 5 * 60_000;
/** Two tries to one PC start at least this far apart, however many events ask for one. */
export const SPACE_MS = 5_000;
/** Flaps beyond this do not lengthen the pause any more (PACE.direct is at its longest by then). */
const MAX_FLAPS = 8;

/**
 * A link to a PC (mesh.ts Link). `via`: 7-2.4, the route it came over (unset: straight). `raced`: it already closed one dial of
 * the other PC in the race window (B-087: a second one replaces it). `replaced`: closed here for a link of its own kind.
 */
export interface DirectLink { peer: RpcPeer; dialer: string; at: number; via?: Via; raced?: boolean; replaced?: true }

/** The mesh as this file sees it. */
export interface DirectHost {
  /** This PC's device id. */
  me: string;
  timers: Timers;
  random?: () => number;
  log: Logger;
  now(): number;
  /** The link in use, while it is up. */
  link(deviceId: string): DirectLink | undefined;
  /** The straight ways to a PC and its key; undefined: it is not linked (any more). */
  ways(deviceId: string): (Ways & { fingerprint: string }) | undefined;
  /** A link to that PC may go on over another way: still linked, and it did not say goodbye. */
  wanted(deviceId: string): boolean;
  signer(): Signer;
  peerOf(deviceId: string, channel: SecureChannel, via: Via): RpcPeer;
  /** Makes `peer` the link and returns the one that stays (mesh.ts attach). */
  attach(deviceId: string, peer: RpcPeer, dialer: string, via?: Via): RpcPeer;
}

/** The tries to one PC. `due`: when the pending one starts; `straightAt`: since when the link in use is a straight one; `said`: the reasons already logged as info since the last one. */
interface Slot { step: number; flaps: number; running: boolean; triedAt: number; straightAt?: number; handle?: unknown; due: number; said: Set<string> }
/** A link held beside the one in use: a tunnel that was replaced, or a straight one that has not proven itself yet. `watched`: `check` runs for it, or its end is timed. */
interface Spare extends DirectLink { handles: unknown[]; watched?: boolean }

const onTunnel = (link: DirectLink | undefined): link is DirectLink & { via: 'tunnel' } => link?.via === 'tunnel';
/** Whether the other side answers over this link; `ms` unset: the usual deadline of a call. */
const answers = (peer: RpcPeer, ms?: number): Promise<boolean> => peer.call('ping', null, { timeoutMs: ms }).then(() => true, () => false);

export class MeshDirect {
  private readonly host: DirectHost;
  private readonly slots = new Map<string, Slot>();
  private readonly spares = new Map<string, Map<RpcPeer, Spare>>();

  constructor(host: DirectHost) { this.host = host; }

  /** A second link to a PC whose link is up: whether `next` takes over. A tunnel it takes over from stays open (`attached`), and a tunnel that came beside a straight link is held. */
  meet(deviceId: string, current: DirectLink, next: DirectLink): boolean {
    if (onTunnel(next) && !onTunnel(current)) { void this.check(deviceId, this.hold(deviceId, next)); return false; }
    if (onTunnel(current) && !onTunnel(next)) return true;
    // Both sides dialed at once: each side uses the link dialed by the smaller id. B-087: once – a second dial of the
    // other PC shows it does not hold that link (live 09.11.: 20 of its dials closed in 10 s while nothing synced).
    const smaller = this.host.me < deviceId ? this.host.me : deviceId, decides = this.host.me === smaller;
    if (current.dialer === smaller && next.dialer !== smaller && next.at - current.at < RACE_MS && !current.raced) {
      current.raced = true;
      if (decides) next.peer.channel.close(); else this.wait(deviceId, next);
      return false;
    }
    // Each PC may open several ways at once, and the links arrive in another order at each end. If both ends closed one,
    // none might be left: only the smaller id closes, the other end holds what it does not use until then (`attached`, `wait`).
    if (!decides) return true;
    current.replaced = true;
    current.peer.channel.close();
    return true;
  }

  /** `link` is the one in use now; `from`: the one before it, if any (still open: the tunnel it took over from, or a second straight one that the other PC closes). */
  attached(deviceId: string, link: DirectLink, from?: DirectLink): void {
    this.release(deviceId, link.peer);
    const slot = this.slot(deviceId), now = this.host.now();
    this.disarm(slot);
    if (onTunnel(link)) {
      if (slot.straightAt !== undefined) slot.flaps = now - slot.straightAt < HELD_MS ? Math.min(slot.flaps + 1, MAX_FLAPS) : 0;
      slot.straightAt = undefined;
      slot.step = (link.dialer === this.host.me ? 2 : 0) + slot.flaps;
      this.arm(deviceId, slot);
      return;
    }
    slot.straightAt = now;
    slot.said.clear();
    if (from && !from.peer.channel.closed) {
      this.moved(deviceId, from, link);
      if (onTunnel(from)) this.hold(deviceId, from); else this.wait(deviceId, from);
    }
    // Also one held since before: its `check` found no link while the last one had ended and its end was not told yet (channel.ts).
    for (const spare of this.held(deviceId)) if (onTunnel(spare) && !spare.watched) void this.check(deviceId, spare);
  }

  /** Something changed that may have opened a straight way: the pauses start over. Nothing for a PC whose link is not a tunnel. */
  soon(deviceId: string): void {
    if (!onTunnel(this.host.link(deviceId))) return;
    const slot = this.slot(deviceId);
    slot.step = (this.host.me < deviceId ? 0 : 1) + slot.flaps; // one step apart, so that not both dial on the same beat
    if (!slot.running) this.arm(deviceId, slot);
  }

  /** The link in use ended: a held one takes its place (true), or there is none and that PC is offline. */
  fallBack(deviceId: string, ended: DirectLink): boolean {
    const slot = this.slots.get(deviceId);
    if (slot) this.disarm(slot);
    const held = this.held(deviceId), next = held.find((spare) => !onTunnel(spare)) ?? held[0];
    if (!next) return false;
    if (!this.host.wanted(deviceId)) { for (const spare of held) spare.peer.channel.close(); return false; }
    this.moved(deviceId, ended, next);
    this.host.attach(deviceId, next.peer, next.dialer, next.via);
    return true;
  }

  /** That PC is no longer linked: no more tries, and what is held ends with its work (rpc-peer.ts stop). */
  end(deviceId: string): void {
    const slot = this.slots.get(deviceId);
    if (slot) this.disarm(slot);
    this.slots.delete(deviceId);
    for (const spare of this.held(deviceId)) spare.peer.stop();
  }

  /** Every link ends. */
  clear(): void { for (const id of new Set([...this.slots.keys(), ...this.spares.keys()])) this.end(id); }

  // ---------------------------------------------------------------- the tries

  private slot(deviceId: string): Slot {
    const slot = this.slots.get(deviceId) ?? { step: 0, flaps: 0, running: false, triedAt: -Infinity, due: 0, said: new Set() };
    this.slots.set(deviceId, slot);
    return slot;
  }

  private disarm(slot: Slot): void {
    if (slot.handle !== undefined) this.host.timers.clear(slot.handle);
    slot.handle = undefined;
  }

  /** The next try, after the pause of its step. A pending one that comes sooner stands (one whose time is over was held up by sleep). */
  private arm(deviceId: string, slot: Slot): void {
    const now = this.host.now(), since = now - slot.triedAt;
    const space = since >= 0 && since < SPACE_MS ? SPACE_MS - since : 0;
    const wait = Math.max(jittered(againIn(slot.step + 1, PACE.direct), this.host.random), space);
    if (slot.handle !== undefined && slot.due >= now && slot.due <= now + wait) return;
    this.disarm(slot);
    slot.due = now + wait;
    slot.handle = this.host.timers.set(() => { slot.handle = undefined; void this.attempt(deviceId, slot); }, wait);
  }

  /** One try of every straight way beside the running tunnel. Whatever comes of it, the tunnel stays the link until `take`. */
  private async attempt(deviceId: string, slot: Slot): Promise<void> {
    const { host } = this, tunnel = host.link(deviceId);
    if (slot.running || !onTunnel(tunnel)) return; // the end of a running one arms the next
    slot.running = true;
    slot.step++;
    const startedAt = slot.triedAt = host.now();
    let ways: ReturnType<DirectHost['ways']>, linked = false;
    try {
      ways = host.ways(deviceId);
      if (ways) {
        const routes = ways.routes.map((open) => () => this.atQuiet(open, tunnel.peer));
        const result = await openChannel(routes, host.signer(), ways.fingerprint, () => host.link(deviceId) !== tunnel); // the other side's try was faster
        if ('channel' in result) linked = await this.take(deviceId, host.peerOf(deviceId, result.channel, ways.way()), ways.way());
      }
    } catch { /* a try that fails changes nothing; its reasons are in the line below */ }
    slot.running = false;
    if (ways) {
      const tried = ways.tried(linked), fresh = linked || !ways.dialed() ? [] : tried.split(', ').filter((reason) => !slot.said.has(reason));
      for (const reason of fresh) slot.said.add(reason);
      host.log[linked || fresh.length ? 'info' : 'debug']('peer direct try', { deviceId, result: linked ? 'linked' : 'not linked', ...(linked ? { way: ways.way() } : {}), tried, ms: host.now() - startedAt });
    }
    if (this.slots.get(deviceId) === slot && onTunnel(host.link(deviceId))) this.arm(deviceId, slot);
  }

  /** `open`'s socket once the tunnel carries no call, at the latest after QUIET_MS (an older other side cuts what runs there). */
  private async atQuiet(open: () => Promise<SocketLike>, tunnel: RpcPeer): Promise<SocketLike> {
    const socket = await open();
    if (tunnel.idle()) return socket;
    return new Promise((resolve, reject) => {
      const go = () => { this.host.timers.clear(handle); resolve(socket); };
      const handle = this.host.timers.set(go, QUIET_MS);
      void tunnel.whenIdle().then(go);
      socket.onClose(() => { this.host.timers.clear(handle); reject(new Error('closed while it waited')); });
    });
  }

  /** The straight link this PC dialed becomes the one in use once the other side answers over it; false: it did not. */
  private async take(deviceId: string, peer: RpcPeer, via: Via): Promise<boolean> {
    const { host } = this;
    this.hold(deviceId, { peer, dialer: host.me, at: host.now(), via });
    if (host.link(deviceId) && !(await answers(peer, ALIVE_MS))) { peer.channel.close(); return false; }
    if (host.link(deviceId)?.peer === peer) return true; // the tunnel ended meanwhile and this one stepped in (fallBack)
    return !peer.channel.closed && host.attach(deviceId, peer, host.me, via) === peer; // both sides may do this at once: the tie-break decides
  }

  // ---------------------------------------------------------------- the links beside the one in use

  private held(deviceId: string): Spare[] { return [...(this.spares.get(deviceId)?.values() ?? [])].filter((spare) => !spare.peer.channel.closed); }
  private holds(deviceId: string, spare: Spare): boolean { return this.spares.get(deviceId)?.get(spare.peer) === spare; }

  /** Holds a link beside the one in use until it closes or is taken (`release`); one tunnel at most, the newest. */
  private hold(deviceId: string, link: DirectLink): Spare {
    if (onTunnel(link)) for (const older of this.held(deviceId)) if (onTunnel(older)) older.peer.channel.close();
    const { peer, dialer, at, via } = link, spare: Spare = { peer, dialer, at, via, handles: [] };
    const all = this.spares.get(deviceId) ?? new Map<RpcPeer, Spare>();
    this.spares.set(deviceId, all.set(peer, spare));
    peer.channel.onClose(() => { if (this.holds(deviceId, spare)) this.release(deviceId, peer); });
    return spare;
  }

  /** Holds a second straight link until the PC with the smaller id closes one of the two (`meet`). Both still here after GRACE_MS: one end was lost without a word, and a ping shows which. */
  private wait(deviceId: string, link: DirectLink): void {
    const spare = this.hold(deviceId, link), now = this.host.link(deviceId);
    if (now) void Promise.all([answers(now.peer, LOST_MS), answers(spare.peer, LOST_MS)]).then(([used, held]) => { if (used && !held && this.host.link(deviceId) === now && this.holds(deviceId, spare)) spare.peer.channel.close(); });
    spare.handles.push(this.host.timers.set(() => {
      const used = this.host.link(deviceId);
      if (used) void answers(used.peer, ALIVE_MS).then((alive) => { if (this.holds(deviceId, spare)) (alive ? spare : used).peer.channel.close(); });
    }, GRACE_MS));
  }

  /** No longer held (it is the link in use, or closed); its timers go. */
  private release(deviceId: string, peer: RpcPeer): void {
    const all = this.spares.get(deviceId);
    for (const handle of all?.get(peer)?.handles ?? []) this.host.timers.clear(handle);
    all?.delete(peer);
    if (!all?.size) this.spares.delete(deviceId);
  }

  /** Beside a held tunnel the straight link in use has to answer: then the tunnel may go, else the straight one does and `fallBack` takes the tunnel. */
  private async check(deviceId: string, spare: Spare): Promise<void> {
    spare.watched = true;
    for (;;) {
      const link = this.host.link(deviceId);
      if (!link || onTunnel(link) || !this.holds(deviceId, spare)) { spare.watched = false; return; } // the next straight link asks again (`attached`)
      const alive = await answers(link.peer, ALIVE_MS);
      if (!alive) link.peer.channel.close();
      else if (this.host.link(deviceId) === link && this.holds(deviceId, spare)) { this.drain(deviceId, spare); return; }
    }
  }

  private drain(deviceId: string, spare: Spare): void {
    const { timers } = this.host;
    spare.handles.push(timers.set(() => spare.peer.channel.close(), DRAIN_MS), timers.set(() => { void this.emptied(deviceId, spare); }, GRACE_MS));
  }

  /** Closes a held tunnel once no call runs on it either way and the other side has all that was sent (its answer to a ping comes last). */
  private async emptied(deviceId: string, spare: Spare): Promise<void> {
    while (this.holds(deviceId, spare)) {
      await spare.peer.whenIdle();
      if (await answers(spare.peer) && !spare.peer.idle()) continue; // a call came in the meantime
      if (this.holds(deviceId, spare)) spare.peer.channel.close();
    }
  }

  private moved(deviceId: string, from: DirectLink, to: DirectLink): void {
    this.host.log.info('peer link moved', { deviceId, from: from.via ?? 'direct', to: to.via ?? 'direct', afterMs: this.host.now() - from.at });
  }
}
