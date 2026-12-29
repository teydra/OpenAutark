// DeviceService: the linked PCs – one live connection each (channel.ts). Trust is the devices list: a PC unknown here
// showing its row signed by a device of my list is taken (`setCompany`, company/trust.ts); colleagues stay unlinked.
// Owns: storing a proven PC (`add`, after remote/*), peer connections, their status, forwarding calls, addresses, the
// method registry (link kinds: mesh-methods.ts), rename/revoke.
// Dialing (reach.ts): the addresses each PC told, WebRTC, then the meeting server's tunnel, whose link moves to a
// straight way once there is one (mesh-direct.ts). `reconnect()` dials every PC without a live link. Retries: one rule
// and one timer per PC (mesh-retry.ts) – the larger id a step behind, a refusal ends it. If both dial at once, the
// smaller id's link stays. Only the keepalive (keepalive.ts, 15 s pings) judges a live link. `bye` tells every link why
// this PC goes (device.bye → Device.away, away.ts); `wake` sends a signed wake to an own PC's helper (wake.ts). Addresses
// and caps go at link-up and on change (`device.addresses`).
// A PC below the version floor (floor.ts) keeps an update-only link: never online, only `floor` methods pass.
// Never: links a PC without a finished connect flow, polls (only backoff timers), cuts a live link or runs tools itself.

import type { Bus } from '../bus.ts';
import type { Clock, DeviceService, Logger } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { memberHere } from '../numbers/entries.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Device, DeviceCaps } from '../../shared/model/devices.ts';
import { acceptSecure, type SocketLike } from './channel.ts';
import type { DeviceIdentity } from './identity.ts';
import { b64url, fingerprintOf, fromB64url } from './keys.ts';
import { deviceName, validAddress, type PeerInfo } from './pair-proof.ts';
import { DevicesRepo, publicDevice, type DeviceRecord } from './repo.ts';
import { MAX_ADDRESSES, addressesPatch, openChannel, seenText, waysTo, type MeshCompany, type MeshMeeting, type Via } from './reach.ts';
import { realTimers, type Timers } from '../flow/timers.ts';
import type { DeviceLoad } from './load.ts';
import { withLink } from './link-quality.ts';
import { RpcPeer, type PeerHandler } from './rpc-peer.ts'; import type { LinkTraffic } from './link-traffic.ts';
import { MeshRetries, type RetryReason } from './mesh-retry.ts';
import { MeshDirect, type DirectLink } from './mesh-direct.ts';
import { BYE_METHOD, awayOf, isLeft, sayBye, type ByeReason } from './away.ts';
import { capsTold, helperWaits, startResting, wakeKey, type Asked, type Waker } from './wake.ts';
import { WakeWays, type RelayWaker } from './relay-wake.ts';
import { lanWakeOf, ownMacs, wakeOwn } from './wol.ts';
import { EVERY_LINK, MeshMethods, kindOf, type LinkKind, type MethodOptions } from './mesh-methods.ts';
import { belowFloor, outdatedError, tooOldHere } from './floor.ts';
import { behindOf, waitsOf } from './sync/health.ts'; import { underCompany } from './sync/seat.ts';

export type { Timers };
export { CEO_LINKS, EVERY_LINK, type LinkKind } from './mesh-methods.ts';

export interface MeshDeps {
  db: Db;
  identity: DeviceIdentity;
  clock: Clock;
  log: Logger;
  bus: Bus;
  /** Opens a WebSocket to a peer runtime at its base URL (compose/peer-dial.ts: ws(s)://…/peer?to=<fingerprint of the PC meant>). */
  dial(address: string, to?: string): Promise<SocketLike>;
  timers?: Timers;
  random?: () => number; // the retries' ±20 % spread (Math.random; tests pass 0.5 for exact steps)
  load?(): DeviceLoad; traffic?: LinkTraffic; // this PC's load, answered with every ping (load.ts; devices.list shows it); what the links carry (link-traffic.ts)
  userName?(n: number): string | undefined; // P4: user n as the numbers island names them (the legend's) – whose a device is (Device.userName)
  userRole?(n: number): 'ceo' | 'member' | undefined; // 2.1.83: user n's role as the numbers island has it (Device.member)
}

/** The longest a single liveness ping waits for its answer (devices.list, list-tool.ts); it never cuts a link. */
export const PROBE_MS = 5_000;
export const ADDRESSES_METHOD = 'device.addresses';
/** `outdated`: the other PC is below the version floor – an update-only link (floor.ts). `mine`: told last as my own PC (sendAddresses). */
interface Link extends DirectLink { outdated?: true; mine?: boolean }

/** Nothing was sent: the device is unknown, revoked, or the mesh is closed. */
const notLinked = (deviceId: string) => new WorkforceError('not_found', 'This device is not linked.', { details: { deviceId, reachable: false } });
/** Stopped before anything was sent (reachable: false → a plain failure, not an unknown effect). */
const cancelled = (deviceId: string) => new WorkforceError('cancelled', 'Cancelled.', { details: { deviceId, reachable: false } });

export class DeviceMesh implements DeviceService {
  private readonly deps: MeshDeps;
  private readonly repo: DevicesRepo;
  private readonly timers: Timers;
  private links = new Map<string, Link>();
  private dialing = new Map<string, Promise<RpcPeer>>();
  private readonly retries: MeshRetries;
  private readonly direct: MeshDirect; // 16.1.4: a link on the tunnel moves to a straight way
  /** Linked PCs whose last dial failed or whose link closed (status 'offline'). */
  private unreachable = new Set<string>();
  private readonly methods = new MeshMethods();
  private meeting?: MeshMeeting;
  private company?: MeshCompany; private readonly wakes: WakeWays;
  private phones?: Pick<DeviceService, 'call' | 'online'>; // P8: linked phones (devices/phones) – called over their channel, online while linked
  /** The addresses and caps this PC last sent its links (a change goes out, sendAddresses). */
  private ownState = ''; private closed = false;

  constructor(deps: MeshDeps) {
    this.deps = deps; this.wakes = new WakeWays(deps);
    this.repo = new DevicesRepo(deps.db);
    this.timers = deps.timers ?? realTimers;
    this.retries = new MeshRetries(this.timers, (deviceId) => { void this.connect(deviceId).catch(() => undefined); }, deps.random);
    this.direct = new MeshDirect({
      me: deps.identity.deviceId, timers: this.timers, random: deps.random, log: deps.log, now: () => deps.clock.now(), signer: () => this.signer(),
      link: (id) => (this.live(id) ? this.links.get(id) : undefined),
      ways: (id) => { const record = this.wanted(id); return record && { ...this.ways(record), fingerprint: record.fingerprint }; },
      wanted: (id) => { const record = this.wanted(id); return Boolean(record && !record.away); },
      peerOf: (id, channel, via) => this.peerOf(id, channel, via), attach: (id, peer, dialer, via) => this.attach(id, peer, dialer, via),
    });
    deps.bus.on('numbers.changed', () => { for (const [id, link] of this.links) if (!link.mine && this.mine(id)) this.sendAddresses(id); }); // a linked PC that is mine from now on hears how this one is woken
    const floor = { floor: true }; // these also pass on an update-only link (floor.ts): its own updater hears this PC's version
    this.register('ping', async (_params, from) => ({ ok: true, at: deps.clock.now(), ...(deps.load && kindOf(deps.db, this.repo.get(from)) === 'ceo' ? { load: deps.load() } : {}) }), EVERY_LINK, floor); // load: my own PCs only
    this.register('device.caps', async (_params, from) => capsTold(this.self().caps, this.mine(from)), EVERY_LINK, floor);
    this.register(ADDRESSES_METHOD, async (params, from) => this.received(params, from), EVERY_LINK, floor);
    this.register(BYE_METHOD, async (params, from) => { if (isLeft(params)) setTimeout(() => { try { this.revoke(from); } catch { /* gone already */ } }, 0); else { const away = awayOf(params, deps.clock.now()); if (away && this.repo.patch(from, { away })) this.emit(from); } return { ok: true }; }, EVERY_LINK, floor); // a PC that left: dropped after this answer
  }

  // ---------------------------------------------------------------- DeviceService

  self(): Device {
    return publicDevice(this.repo.get(this.deps.identity.deviceId)!);
  }

  list(): Device[] {
    return this.repo.list().map((record) => this.view(record));
  }

  online(deviceId: string): boolean {
    if (deviceId === this.deps.identity.deviceId || this.phones?.online(deviceId)) return true;
    const link = this.links.get(deviceId);
    return Boolean(link && !link.peer.channel.closed && !link.outdated); // an update-only link is not "online" (floor.ts)
  }

  /** Runs `method` on a device; a linked PC without a live link is dialed first. A stop during the dial sends nothing. */
  async call(deviceId: string, method: string, params: unknown, signal?: AbortSignal, timeoutMs?: number): Promise<unknown> {
    if (deviceId === this.deps.identity.deviceId) {
      const handler = this.methods.own(method);
      if (!handler) throw new WorkforceError('not_found', `Unknown device method ${method}.`);
      return handler(params, deviceId, signal ?? new AbortController().signal);
    }
    if (this.phones?.online(deviceId)) return this.phones.call(deviceId, method, params, signal, timeoutMs); // P8: a linked phone
    const peer = await this.connectUntil(deviceId, signal);
    if (signal?.aborted) throw cancelled(deviceId);
    if (belowFloor(peer.channel.peerVersion) && !this.methods.floor(method)) { const pc = this.repo.get(deviceId); throw outdatedError(deviceId, pc?.name ?? deviceId, pc?.caps.version); } // an update-only link (floor.ts)
    return peer.call(method, params, { signal, timeoutMs, ...(method === 'tools.call' ? { timeoutMs: 2 ** 31 - 1 } : {}) }); // a tool's own limits and the turn's stop bound it
  }

  // ---------------------------------------------------------------- management

  /** What is asked before a method of one's own PCs runs here (mesh-methods.ts agree). */
  agreeFirst(agree: (from: string) => Promise<void>): void { this.methods.agree = agree; }

  /** The one extension point for peer methods of any module; `kinds`: the links that reach it (EVERY_LINK: employees' PCs too); `floor`: an update-only link too (mesh-methods.ts). */
  register(method: string, handler: PeerHandler, kinds: readonly LinkKind[] = ['ceo', 'employer'], options?: MethodOptions): void {
    this.methods.register(method, handler, kinds, options);
  }

  /** The meeting server's extra ways in, and (setWaker) the connection a wake goes through (wake.ts) – undefined: none. */
  setMeeting(meeting: MeshMeeting | undefined): void { this.meeting = meeting; }
  setWaker(waker: Waker | undefined): void { this.wakes.server = waker; } setRelayWaker(waker: RelayWaker | undefined): void { this.wakes.relays = waker; } // the same wake over the public relays
  setPhones(phones: Pick<DeviceService, 'call' | 'online'> | undefined): void { this.phones = phones; } // P8: devices.call reaches a linked phone
  setCompany(company: MeshCompany | undefined): void { this.company = company; } // P5: rows in my hellos, trust by a row
  bye(reason: ByeReason, rests?: true): Promise<void> { return sayBye([...this.links.values()].filter((link) => !link.peer.channel.closed).map((link) => link.peer), reason, rests); } // before a deliberate stop: why this PC goes, to every live link (away.ts, at most BYE_MS)
  waiting(deviceId: string): Promise<boolean> { return helperWaits(this.wakes.server, this.mine(deviceId)); } // is a linked own PC on, with only its app closed? wake() starts it (wake.ts)
  wake(deviceId: string): Promise<{ packet: boolean; helper: boolean }> { const record = this.mine(deviceId); return wakeOwn(this, record, this.deps.clock.now(), () => this.wakes.send(record, false)); } // the helper's signed wake, then Wake-on-LAN (wol.ts); my other PCs: sync/wake-near.ts
  lanWake(deviceId: string): Promise<boolean> { return lanWakeOf(this, this.mine(deviceId), this.deps.clock.now()); } // 8-L3: my own PC a call could not reach (call-ends.ts)
  restWakeReady(): boolean { return this.wakes.ready(); }
  startResting(deviceId: string): Promise<Asked> { const record = this.mine(deviceId); return startResting(record, this.online(deviceId), () => this.wakes.send(record, true)); } // rest-wake.ts: marked, only a resting company starts
  private mine(id: string): DeviceRecord | undefined { const record = this.repo.get(id); return kindOf(this.deps.db, record) === 'ceo' ? record : undefined; } // only this PC's own person's

  /** This PC's identity as the connect flow presents it. */
  selfInfo(): PeerInfo {
    const self = this.repo.get(this.deps.identity.deviceId)!;
    return { id: self.id, name: self.name, role: 'home', pub: b64url(this.deps.identity.publicKey), addresses: self.addresses.filter(validAddress).slice(0, MAX_ADDRESSES) };
  }

  /**
   * Stores a PC the connect flow proved (remote/*) and connects: the requester ('joiner') dials at
   * once, the accepting side waits for that dial and retries after the first backoff step.
   * A device id with another key is never that PC, and a key another device holds never a second one: refused, nothing changes.
   */
  add(info: PeerInfo, options: { side: 'joiner' | 'inviter'; personId?: string; joinedAs?: 'ceo' | 'employee' | 'colleague'; /** whose, as Accept named it */ user?: number }): Device {
    if (info.id === this.deps.identity.deviceId) throw new WorkforceError('bad_request', 'A device cannot link with itself.');
    const existing = this.repo.get(info.id);
    const active = existing && !existing.revokedAt && existing.status !== 'revoked';
    if (active && (existing.kind !== 'pc' || existing.publicKey !== info.pub)) {
      throw new WorkforceError('forbidden', 'This device id already belongs to a linked device with another key. Remove that device first.');
    }
    const holder = this.repo.byFingerprint(fingerprintOf(fromB64url(info.pub))); // one key, one device (mine included)
    if (holder && holder.id !== info.id) throw new WorkforceError('forbidden', 'This key already belongs to another device.');
    const now = this.deps.clock.now();
    const record = this.repo.upsert({
      id: info.id, name: info.name, kind: 'pc', role: 'home', fingerprint: fingerprintOf(fromB64url(info.pub)), publicKey: info.pub,
      addresses: info.addresses, caps: active ? existing.caps : {}, status: 'offline', self: false, pairedAt: now, lastSeenAt: now,
      ...(options.personId ? { personId: options.personId } : {}), ...(options.joinedAs ? { joinedAs: options.joinedAs } : {}), user: options.user,
    });
    this.emit(record.id);
    this.linked(record.id, options.side);
    return this.view(record);
  }

  /** Updates this device's advertised addresses/caps/name; new addresses and caps go to every online PC. */
  updateSelf(patch: { addresses?: string[]; caps?: DeviceCaps; name?: string }): Device {
    const current = this.repo.get(this.deps.identity.deviceId)!;
    const next = this.repo.patch(current.id, {
      addresses: patch.addresses ?? current.addresses,
      caps: patch.caps ? { ...current.caps, ...patch.caps } : current.caps,
      name: patch.name ?? current.name,
    })!;
    this.deps.bus.emit('device.upserted', this.view(next));
    const own = JSON.stringify([next.addresses, next.caps]);
    if (own !== this.ownState) {
      this.ownState = own;
      for (const id of this.links.keys()) if (this.online(id)) this.sendAddresses(id);
    }
    return this.view(next);
  }

  rename(id: string, name: string): Device {
    const clean = deviceName(name);
    if (!clean) throw new WorkforceError('bad_request', 'Name is empty.');
    const next = this.repo.patch(id, { name: clean });
    if (!next) throw new WorkforceError('not_found', 'Device not found.');
    this.deps.bus.emit('device.upserted', this.view(next));
    // The sync tells the company's other devices (5.1.50, sync/kinds/numbers.ts); of a member's PC they take its own name only (sync/access.ts).
    if (next.n !== undefined && (next.self || !memberHere(this.deps.db))) this.deps.bus.emit('numbers.changed', { list: 'devices', n: next.n });
    return this.view(next);
  }

  /** Ends a PC here; `at`: when it was removed (a signed removal), else the time its row already says, else now; `last`: what it still hears over its link. */
  revoke(id: string, at?: number, last?: { method: string; params: unknown }): void {
    if (id === this.deps.identity.deviceId) throw new WorkforceError('bad_request', 'This device cannot remove itself.');
    const next = this.repo.end(id, at, this.deps.clock.now());
    if (!next) throw new WorkforceError('not_found', 'Device not found.');
    this.retries.cancel(id); this.direct.end(id);
    const link = this.links.get(id);
    this.links.delete(id); this.unreachable.delete(id);
    link?.peer.stop(last);
    this.deps.bus.emit('device.upserted', this.view(next));
  }

  /** Called once at startup, after the peer listener is up: connects every linked PC. */
  start(): void { this.updateSelf({ caps: { wakeKey: wakeKey(this.deps.db, this.deps.clock.now()).pub, macs: ownMacs(), restWakes: true } }); this.reconnect(); } // 8-L3: my MACs, for a Wake-on-LAN packet while I sleep

  /** The network changed or this PC woke: dials every linked PC without a live link; one on the tunnel looks for a straight way (event-driven, never a timer). A live link is the keepalive's to judge. */
  reconnect(): void {
    if (this.closed) return;
    this.meeting?.fresh?.();
    for (const record of this.repo.list({ kinds: ['pc'] })) {
      if (!this.linkable(record)) continue;
      const link = this.links.get(record.id);
      if (!link || link.peer.channel.closed) this.redial(record.id); else this.direct.soon(record.id);
    }
  }

  /** A PC was just added: the joiner dials at once; the inviter waits for that dial and retries after the first step. */
  linked(deviceId: string, side: 'joiner' | 'inviter'): void {
    if (this.closed || this.online(deviceId)) return;
    this.unreachable.delete(deviceId);
    this.retries.cancel(deviceId);
    if (side === 'joiner') { void this.connect(deviceId).catch(() => undefined); return; }
    this.emit(deviceId); // connecting
    this.retry(deviceId, 'linked');
  }

  /**
   * A linked PC came online at the meeting server: the smaller id (or either side while the two never linked) dials now,
   * the larger id one backoff step behind – the smaller id's link usually comes first and its attach ends that timer.
   */
  cameOnline(deviceId: string, everLinked: boolean): void {
    if (this.closed || this.online(deviceId)) { this.direct.soon(deviceId); return; }
    if (!everLinked || this.deps.identity.deviceId < deviceId) { this.redial(deviceId); return; }
    this.retries.cancel(deviceId); this.retry(deviceId, 'closed');
  }

  close(): void { this.closed = true; this.retries.clear(); this.unlink(); this.deps.traffic?.flush(); }
  unlink(only?: string): void { const ended = [...this.links].filter(([id]) => only === undefined || id === only); if (only === undefined) { this.retries.cancelAll(); this.direct.clear(); } else { this.retries.cancel(only); this.direct.end(only); this.unreachable.add(only); } for (const [id] of ended) this.links.delete(id); for (const [, link] of ended) link.peer.stop(); if (!this.closed) for (const [id] of ended) { this.unreachable.add(id); this.markSeen(id, 'offline'); } } // every link ends (removed-here.ts), or this PC's alone (company/held-links.ts)

  // ---------------------------------------------------------------- connections

  /** Server side of `/peer` (the HTTP server, the peer listener or a meeting-server tunnel); undefined: the other link stays (race). */
  async accept(socket: SocketLike, expect?: string, via: Via = 'direct'): Promise<string | undefined> { // expect: only this PC (pc-rtc.ts); via: the route it came over (7-2.4)
    const channel = await acceptSecure(socket, this.signer(), async (peerPub, claimedId, rows, removed) => {
      if (this.company?.awaitingRow?.()) return undefined;
      const known = () => { const record = this.repo.byFingerprint(fingerprintOf(peerPub)); return record && this.linkable(record) && record.publicKey === b64url(peerPub) && (!expect || record.fingerprint === expect) ? record.id : undefined; };
      const found = known() ?? (!expect && rows.length && await this.company?.admit(rows, b64url(peerPub), claimedId) ? known() : undefined); // P5: a PC unknown here, by its signed row
      if (!found && removed.length) await this.company?.contrary?.(removed); return found; // not let in, but what it shows may speak against a removal here
    }, undefined, (peerPub, version) => this.company?.refusal?.(b64url(peerPub), version.app)); (socket as { trusted?: () => void }).trusted?.(); // a data channel (rtc-socket.ts) lifts its pre-handshake caps
    const peer = this.peerOf(channel.peerId, channel, via);
    return this.attach(channel.peerId, peer, channel.peerId, via) === peer ? channel.peerId : undefined;
  }

  /** Returns a live connection to a linked PC, dialing it if needed. */
  connect(deviceId: string): Promise<RpcPeer> {
    const live = this.live(deviceId);
    if (live) return Promise.resolve(live);
    const inflight = this.dialing.get(deviceId);
    if (inflight) return inflight;
    const record = this.wanted(deviceId);
    if (!record) return Promise.reject(notLinked(deviceId));
    const attempt = this.dial(record).then(
      (peer) => { this.dialing.delete(deviceId); return peer; },
      (error: unknown) => {
        this.dialing.delete(deviceId);
        if (this.live(deviceId)) throw error; // the other PC's dial linked meanwhile: nothing to retry, not offline
        const was = this.unreachable.has(deviceId);
        this.unreachable.add(deviceId);
        if (!was) this.emit(deviceId); // B-087: a PC already offline is not announced again on every retry
        // every failure retries by the rule; a refusal (4003) ends it – the other PC unlinked this one, or right after linking has not stored it yet (one more dial)
        const refused = error instanceof WorkforceError && error.details?.refused === true;
        const retry = this.retry(deviceId, refused ? 'refused' : 'failed');
        const cause = (error as Error)?.cause ?? error;
        // info when the PC turns unreachable or refuses; a PC that is off fails quietly every 30 s
        this.deps.log[refused || !was ? 'info' : 'debug']('device dial failed', { deviceId, refused, retry, error: String((cause as Error)?.message ?? cause) });
        throw error;
      },
    );
    this.dialing.set(deviceId, attempt);
    if (!this.unreachable.has(deviceId)) this.emit(deviceId); // connecting (B-087: a PC already offline stays offline while redialed)
    return attempt;
  }

  private connectUntil(deviceId: string, signal?: AbortSignal): Promise<RpcPeer> {
    if (!signal) return this.connect(deviceId);
    if (signal.aborted) return Promise.reject(cancelled(deviceId));
    return new Promise((resolve, reject) => {
      const stop = () => reject(cancelled(deviceId));
      signal.addEventListener('abort', stop, { once: true });
      void this.connect(deviceId).then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
    });
  }

  /** The routes to a linked PC (direct sockets or WebRTC only). */
  private ways(record: DeviceRecord) { return waysTo(record, this.repo.get(this.deps.identity.deviceId)?.addresses ?? [], (address, to) => this.deps.dial(address, to), this.meeting); }

  /** One dial over the routes in their order. `refused`: a socket opened and the other PC closed it before answering the handshake – it does not accept this PC. */
  private async dial(record: DeviceRecord): Promise<RpcPeer> {
    const deviceId = record.id;
    const ways = this.ways(record);
    const result = await openChannel(ways.routes, this.signer(), record.fingerprint, () => Boolean(this.live(deviceId)));
    if ('stale' in result) {
      const peer = this.live(deviceId);
      if (peer) return peer; // the link the other PC dialed meanwhile stays
    } else if ('channel' in result) {
      const way = ways.way(), peer = this.attach(deviceId, this.peerOf(deviceId, result.channel, way), this.deps.identity.deviceId, way);
      if (peer.channel === result.channel) this.deps.log.info('peer dialed', { deviceId, way }); // accepted links log 'peer connected' (http/peer.ts)
      return peer;
    }
    const { error, said, ...ended } = 'stale' in result ? { refused: false, error: new Error('the link that came up meanwhile closed again'), said: [] } : result; let { refused } = ended;
    for (const text of said) if (await this.company?.refused?.(text)) { refused = true; break; } // each until one is believed: a wrong device may have said the first
    const latest = this.repo.get(deviceId) ?? record;
    const message = `${latest.name} is not reachable (${seenText(latest.lastSeenAt, this.deps.clock.now())}).`;
    throw new WorkforceError('unavailable', message, { cause: error, details: { deviceId, reachable: false, ...(refused ? { refused } : {}) } }); // connect logs it
  }

  /** The live link's peer, if one is up. */
  private live(deviceId: string): RpcPeer | undefined { const link = this.links.get(deviceId); return link && !link.peer.channel.closed ? link.peer : undefined; }

  /** An RpcPeer for `deviceId`: its link kind reaches the methods registered for that kind; `via`: the way it counts under. */
  private peerOf(deviceId: string, channel: ConstructorParameters<typeof RpcPeer>[0], via: Via = 'direct'): RpcPeer {
    const below = belowFloor(channel.peerVersion);
    return new RpcPeer(channel, (method) => this.methods.resolve(method, () => kindOf(this.deps.db, this.repo.get(deviceId)), below, () => tooOldHere(this.self().name, this.self().caps.version)), this.deps.traffic?.link(deviceId, channel, via));
  }

  private redial(deviceId: string): void {
    this.retries.cancel(deviceId);
    void this.connect(deviceId).catch(() => undefined); // a failure schedules the retry
  }

  /** Makes `peer` the link to `deviceId` and returns the link that stays (two at once: mesh-direct.ts meet). */
  private attach(deviceId: string, peer: RpcPeer, dialer: string, via?: Via): RpcPeer {
    const record = this.wanted(deviceId);
    if (!record) {
      peer.channel.close();
      throw notLinked(deviceId);
    }
    const now = this.deps.clock.now(), current = this.links.get(deviceId), outdated = belowFloor(peer.channel.peerVersion);
    const link: Link = { peer, dialer, at: now, ...(outdated ? { outdated: true as const } : {}), ...(via ? { via } : {}) };
    if (current && current.peer !== peer && !current.peer.channel.closed && !this.direct.meet(deviceId, current, link)) return current.peer;
    this.links.set(deviceId, link);
    this.unreachable.delete(deviceId);
    this.retries.cancel(deviceId);
    if (!outdated) this.deps.bus.emit('link.up', { deviceId }); // before 'online': who caught up at the link before does it again
    this.markSeen(deviceId, outdated ? 'offline' : 'online'); // an update-only link is seen, never online (floor.ts)
    if (outdated) this.deps.log.info('peer below the version floor: update-only link', { deviceId, version: peer.channel.peerVersion.app ?? record.caps.version ?? 'unknown' });
    peer.channel.onClose((code, why) => {
      // meet closes the old channel synchronously, just before attach installs its replacement.
      if (link.replaced || this.links.get(deviceId) !== link) return;
      this.links.delete(deviceId);
      if (this.direct.fallBack(deviceId, link)) return; // a held link stepped in: never offline
      this.unreachable.add(deviceId);
      this.markSeen(deviceId, 'offline');
      const retry = this.retry(deviceId, 'closed'); // both sides redial (mesh-retry.ts)
      if (!this.closed) this.deps.log.info('peer link closed', { deviceId, code, retry, ...why }); // why: a socket error's cause (channel.ts)
    });
    void peer.call('device.caps', null, { timeoutMs: 10_000 }).then(
      (caps) => { if (caps && typeof caps === 'object') { this.repo.patch(deviceId, { caps: caps as DeviceCaps }); this.emit(deviceId); } }, // F25: windows and main hear its caps (its version)
      () => undefined,
    );
    this.sendAddresses(deviceId);
    this.direct.attached(deviceId, link, current);
    return peer;
  }

  /** `device.addresses` from an authenticated linked PC (reach.ts addressesPatch); a change of its caps is announced. */
  private received(params: unknown, from: string): { ok: true } {
    const record = this.repo.get(from);
    const patch = record && this.linkable(record) ? addressesPatch(record, params) : {};
    if (patch.addresses || patch.caps) this.repo.patch(from, patch);
    if (patch.addresses) { this.meeting?.fresh?.(this.repo.get(from)); this.direct.soon(from); } // one of them may be reachable from here
    if (patch.caps) this.emit(from);
    return { ok: true };
  }

  private sendAddresses(deviceId: string): void {
    const link = this.links.get(deviceId), mine = this.mine(deviceId); if (link) link.mine = mine !== undefined; // the caps with them, so a phone that attaches here shows on that PC too (phone/linked.ts)
    void link?.peer.call(ADDRESSES_METHOD, { addresses: this.selfInfo().addresses, caps: capsTold(this.self().caps, mine) }, { timeoutMs: 10_000 }).catch(() => undefined);
  }

  /** The devices that are out here and that a person is asked about (company/asks.ts): they are not in list(). */
  asked(): Device[] { return this.company?.hold ? this.repo.list({ includeRevoked: true }).filter((record) => record.revokedAt !== undefined).map((record) => this.view(record)).filter((device) => device.held) : []; }

  /** A linked PC this mesh connects to: not revoked, not held, not this PC, not a colleague's (P5: unlinked until P6); none once this PC was removed. */
  private linkable(record: DeviceRecord): boolean {
    return record.kind === 'pc' && !record.self && !record.revokedAt && record.status !== 'revoked' && record.status !== 'pairing' && record.joinedAs !== 'colleague' && !this.company?.removed?.() && !this.company?.awaitingRow?.() && !(record.publicKey && this.company?.held?.(record.publicKey));
  }

  /** The row of a PC this mesh links with, now. */
  private wanted(deviceId: string): DeviceRecord | undefined { const record = this.closed ? undefined : this.repo.get(deviceId); return record && this.linkable(record) ? record : undefined; }

  private retry(deviceId: string, reason: RetryReason): string { // the one way a retry is armed (mesh-retry.ts has the rule); returns what comes next, for the log line
    const record = this.wanted(deviceId);
    if (!record) return 'none: not linked';
    return this.retries.after(deviceId, reason, { smaller: this.deps.identity.deviceId < deviceId, pairedAt: record.pairedAt, now: this.deps.clock.now() });
  }

  private markSeen(deviceId: string, status: 'online' | 'offline'): void {
    if (this.repo.patch(deviceId, { status, lastSeenAt: this.deps.clock.now(), ...(status === 'online' ? { away: undefined } : {}) })) this.emit(deviceId); // back: its goodbye is over
  }

  emit(deviceId: string): void { const record = this.repo.get(deviceId); if (record) this.deps.bus.emit('device.upserted', this.view(record)); } // as clients see it – a phone's link change too (connect.ts)

  private view(record: DeviceRecord): Device { // G: the connection now (link-quality.ts); P2: below the floor, with its version; P4: whose it is
    const user = record.user, userName = user === undefined ? undefined : this.deps.userName?.(user), member = user !== undefined && this.deps.userRole?.(user) === 'member', held = record.publicKey ? this.company?.hold?.(record.publicKey) : undefined; // 2.1.83: a member's security is the CEO's word
    const device = withLink(publicDevice({ ...record, status: this.statusOf(record), ...(held ? { held, ...(record.revokedAt || record.self ? {} : { status: 'offline' as const }) } : {}), ...(userName ? { userName } : {}), ...(member ? { member: true as const } : {}), ...(member && record.self && underCompany(this.deps.db) ? { seat: true as const } : {}), ...behindOf(this.deps.db, record, this.deps.clock.now()) }));
    const link = this.links.get(record.id), shown = link?.via && !link.peer.channel.closed ? { ...device, via: link.via, ...waitsOf(this.deps.db, record.id, link.via) } : device; // 7-2.4: direct, WebRTC or the meeting tunnel
    return this.updateOnly(record.id) ? { ...shown, outdated: record.caps.version ? { version: record.caps.version } : {} } : shown;
  }

  private updateOnly(deviceId: string): boolean { const link = this.links.get(deviceId); return Boolean(link?.outdated && !link.peer.channel.closed); } // the link is up and update-only (the other PC is below the floor)

  private statusOf(record: DeviceRecord): Device['status'] {
    if (record.revokedAt) return 'revoked';
    if (record.self) return 'online';
    if (record.kind !== 'pc') return record.status;
    if (this.online(record.id)) return 'online';
    return this.updateOnly(record.id) || this.unreachable.has(record.id) ? 'offline' : 'connecting'; // B-087: offline while redialed, no flip per retry
  }

  private signer() { const id = this.deps.identity; const app = this.repo.get(id.deviceId)?.caps.version; return { deviceId: id.deviceId, publicKey: id.publicKey, sign: (data: Uint8Array) => id.sign(data), ...(app ? { app } : {}), rows: this.company?.rows() ?? [], removed: this.company?.told?.() ?? [] }; } // P2: `app`; P5: my rows
}
