// DeviceService: the linked PCs – peers, each home of its own data, one live connection each (channel.ts). P5: trust is
// the devices list – a PC unknown here showing its row signed by a device of my list is taken first (`setCompany`,
// company/trust.ts); my rows go in my hellos; colleagues stay unlinked. Owns: storing a proven PC (`add`, after the
// pairing flow of remote/*), peer connections, their status, forwarding calls, addresses, the method registry, rename/revoke.
// Dialing (reach.ts): stored and meeting-seen addresses at once (never this PC's own), WebRTC, then a tunnel through the
// meeting server (`setMeeting`). `reconnect()` dials every linked PC without a live link (start, resume/unlock/online,
// the peer listener opened). Only the smaller deviceId retries with backoff (≤ 30 s; both in a row's first minute) – not
// after a refusal (4003), except once right after linking (mesh-retry.ts); if both dial at once, the smaller id's link
// stays (once per race window). B-077/B-087: both ends ping every 15 s (keepalive.ts) and only the keepalive judges a live
// link; a close soon after a trigger found it live gets one retry on the larger id too (TRIGGER_MS, 5 s); a PC already
// offline stays 'offline' while redialed; dials, closes (with their code) and refusals are info lines. 19.11.2026: `bye`
// tells every live link why this PC goes, a received `device.bye` is Device.away until the link is back (away.ts; 'left'
// drops the PC); `wake` sends a signed wake to an own PC's wake helper (`setWaker`, wake.ts); start() announces the wake key.
// Addresses: at link-up and on every change of addresses or caps each PC sends both (`device.addresses`, reach.ts
// addressesPatch). Link kinds per method: mesh-methods.ts. identity-sync P2: a PC below the version floor (floor.ts) keeps
// an update-only link – never online, only methods registered with `floor` pass; Device.outdated names its version.
// Never: links a PC without a finished connect flow, polls (only backoff timers), cuts a live link or runs tools itself.

import type { Bus } from '../bus.ts';
import type { Clock, DeviceService, Logger } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Device, DeviceCaps } from '../../shared/model/devices.ts';
import { acceptSecure, type SocketLike } from './channel.ts';
import type { DeviceIdentity } from './identity.ts';
import { b64url, fingerprintOf, fromB64url } from './keys.ts';
import { validAddress, type PeerInfo } from './pair-proof.ts';
import { DevicesRepo, publicDevice, type DeviceRecord } from './repo.ts';
import { MAX_ADDRESSES, addressesPatch, directAddresses, openChannel, firstOpen, seenText, untilStopped, type MeshCompany, type MeshMeeting } from './reach.ts';
import type { Timers } from '../schedules/scheduler.ts';
import type { DeviceLoad } from './load.ts';
import { withLink } from './link-quality.ts';
import { RpcPeer, type PeerHandler } from './rpc-peer.ts';
import { FRESH_MS, MeshRetries, TRIGGER_MS, TRIGGER_STEP, pairedWithin, realTimers } from './mesh-retry.ts';
import { BYE_METHOD, awayOf, isLeft, sayBye, type ByeReason } from './away.ts';
import { sendWake, wakeKey, type Waker } from './wake.ts';
import { EVERY_LINK, MeshMethods, type LinkKind, type MethodOptions } from './mesh-methods.ts';
import { FLOOR_METHOD, outdatedError, tooOldHere, unconfirmedError } from './floor.ts';
import { FloorGate } from './floor-gate.ts';

export type { Timers };
export { EVERY_LINK, type LinkKind } from './mesh-methods.ts';

export interface MeshDeps {
  db: Db;
  identity: DeviceIdentity;
  clock: Clock;
  log: Logger;
  bus: Bus;
  /** Opens a WebSocket to a peer runtime at its base URL (compose/peer-dial.ts: ws(s)://…/peer?to=<fingerprint of the PC meant>). */
  dial(address: string, to?: string): Promise<SocketLike>;
  timers?: Timers;
  load?(): DeviceLoad; // this PC's load, answered with every ping (load.ts; devices.list shows it)
  floorConfirmMs?: number; // A2A gate (floor-gate.ts): how long a told floor waits for its confirmation (tests: short)
  userName?(n: number): string | undefined; // P4: user n as the numbers island names them (the legend's) – whose a device is (Device.userName)
}

/** Two links attached this close together count as simultaneous dials (tie-break below). */
const RACE_MS = 10_000;
/** The longest a single liveness ping waits for its answer (devices.list, list-tool.ts); it never cuts a link. */
export const PROBE_MS = 5_000;
export const ADDRESSES_METHOD = 'device.addresses';
const kindOf = (record: DeviceRecord | undefined): LinkKind => (record?.personId || record?.joinedAs === 'colleague' ? 'employee' : record?.joinedAs === 'employee' ? 'employer' : 'ceo'); // a colleague's PC (never dialed) reaches only what every link does

/**
 * `raced`: this link already closed one dial of the other PC in the race window (B-087: a second one replaces it).
 * `triggeredAt`: when a trigger (resume, unlock, online) last found it live – a close within TRIGGER_MS gets one retry on
 * the larger id too (B-087). Whether it is update-only is read against the floor now (`below`, floor.ts).
 */
interface Link { peer: RpcPeer; dialer: string; at: number; raced?: boolean; triggeredAt?: number }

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
  /** Linked PCs whose last dial failed or whose link closed (status 'offline'). */
  private unreachable = new Set<string>();
  private readonly methods = new MeshMethods();
  private meeting?: MeshMeeting;
  private company?: MeshCompany;
  private waker?: Waker;
  private phones?: Pick<DeviceService, 'call' | 'online'>; // P8: linked phones (devices/phones) – called over their channel, online while linked
  /** The addresses and caps this PC last sent its links (a change goes out, sendAddresses). */
  private ownState = '';
  private closed = false;
  private readonly gate: FloorGate; // A2A gate: this PC's version floor (floor-gate.ts)

  constructor(deps: MeshDeps) {
    this.deps = deps;
    this.repo = new DevicesRepo(deps.db);
    this.timers = deps.timers ?? realTimers;
    this.gate = new FloorGate(deps.db, deps.clock, deps.log, this.timers, { links: () => [...this.links].map(([id, link]) => [id, link.peer] as [string, RpcPeer]), seen: (id, status) => this.markSeen(id, status), confirmMs: deps.floorConfirmMs });
    this.retries = new MeshRetries(this.timers, (deviceId) => { void this.connect(deviceId).catch(() => undefined); });
    const floor = { floor: true }; // these also pass on an update-only link (floor.ts): its own updater hears this PC's version
    this.register('ping', async (_params, from) => ({ ok: true, at: deps.clock.now(), ...(deps.load && kindOf(this.repo.get(from)) === 'ceo' ? { load: deps.load() } : {}) }), EVERY_LINK, floor); // load: my own PCs only
    this.register('device.caps', async () => this.self().caps, EVERY_LINK, floor);
    this.register(ADDRESSES_METHOD, async (params, from) => this.received(params, from), EVERY_LINK, floor);
    this.register(BYE_METHOD, async (params, from) => { if (isLeft(params)) setTimeout(() => { try { this.revoke(from); } catch { /* gone already */ } }, 0); else { const away = awayOf(params, deps.clock.now()); if (away && this.repo.patch(from, { away })) this.emit(from); } return { ok: true }; }, EVERY_LINK, floor); // a PC that left: dropped after this answer
    this.register(FLOOR_METHOD, async (params) => this.gate.answer(params, (floor) => this.raiseFloor(floor, 'a linked PC raised its floor')), EVERY_LINK); // A2A gate: stored, then answered (floor-gate.ts)
  }

  floor(): number { return this.gate.floor(); } // this PC's version floor now (A2A gate, floor-gate.ts)
  /** A2A activation gate (Felix #441/#444): raises this PC's floor; answers the floor that stands (stored). A link below it, or not yet confirmed, links for its update only. */
  raiseFloor(floor: number, why: string): number { return this.gate.raiseOver(floor, why); }
  private below(peer: RpcPeer): boolean { return this.gate.held(peer.channel); } // update-only now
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
    return Boolean(link && !link.peer.channel.closed && !this.below(link.peer)); // an update-only link is not "online" (floor.ts) – read against the floor now
  }

  /** Runs `method` on a device; a linked PC without a live link is dialed first. A stop during the dial sends nothing. */
  async call(deviceId: string, method: string, params: unknown, signal?: AbortSignal, timeoutMs?: number): Promise<unknown> {
    if (deviceId === this.deps.identity.deviceId) {
      const handler = this.methods.own(method);
      if (!handler) throw new WorkforceError('not_found', `Unknown device method ${method}.`);
      return handler(params, deviceId, signal ?? new AbortController().signal);
    }
    if (this.phones?.online(deviceId)) return this.phones.call(deviceId, method, params, signal, timeoutMs); // P8: a linked phone
    const peer = await untilStopped(() => this.connect(deviceId), signal, () => cancelled(deviceId));
    if (!this.methods.floor(method)) await untilStopped(() => this.gate.confirming(peer.channel), signal, () => cancelled(deviceId)); // A2A gate: a floor told just now is waited for
    if (signal?.aborted) throw cancelled(deviceId);
    if (this.below(peer) && !this.methods.floor(method)) { const pc = this.repo.get(deviceId); throw this.gate.behind(peer.channel) ? outdatedError(deviceId, pc?.name ?? deviceId, pc?.caps.version) : unconfirmedError(deviceId, pc?.name ?? deviceId); } // an update-only link (floor.ts)
    return peer.call(method, params, { signal, timeoutMs, ...(method === 'tools.call' ? { timeoutMs: 2 ** 31 - 1 } : {}) }); // a tool's own limits and the turn's stop bound it
  }

  // ---------------------------------------------------------------- management

  /** The one extension point for peer methods of any module; `kinds`: the links that reach it (EVERY_LINK: employees' PCs too); `floor`: an update-only link too (mesh-methods.ts). */
  register(method: string, handler: PeerHandler, kinds: readonly LinkKind[] = ['ceo', 'employer'], options?: MethodOptions): void {
    this.methods.register(method, handler, kinds, options);
  }

  /** The meeting server's extra ways in, and (setWaker) the connection a wake goes through (wake.ts) – undefined: none. */
  setMeeting(meeting: MeshMeeting | undefined): void { this.meeting = meeting; }
  setWaker(waker: Waker | undefined): void { this.waker = waker; }
  setPhones(phones: Pick<DeviceService, 'call' | 'online'> | undefined): void { this.phones = phones; } // P8: devices.call reaches a linked phone
  setCompany(company: MeshCompany | undefined): void { this.company = company; } // P5: rows in my hellos, trust by a row
  /** Before a deliberate stop: why this PC goes, to every live link (away.ts, at most BYE_MS). */
  bye(reason: ByeReason): Promise<void> { return sayBye([...this.links.values()].filter((link) => !link.peer.channel.closed).map((link) => link.peer), reason); }
  /** Wakes a linked own PC whose app is closed, through its wake helper (wake.ts). */
  wake(deviceId: string): Promise<void> { return sendWake(this.waker, this.repo.get(deviceId), (data) => this.deps.identity.sign(data), this.deps.clock.now()); }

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
    const clean = name.trim().slice(0, 60);
    if (!clean) throw new WorkforceError('bad_request', 'Name is empty.');
    const next = this.repo.patch(id, { name: clean });
    if (!next) throw new WorkforceError('not_found', 'Device not found.');
    this.deps.bus.emit('device.upserted', this.view(next));
    return this.view(next);
  }

  revoke(id: string): void {
    if (id === this.deps.identity.deviceId) throw new WorkforceError('bad_request', 'This device cannot remove itself.');
    const next = this.repo.patch(id, { status: 'revoked', revokedAt: this.deps.clock.now() });
    if (!next) throw new WorkforceError('not_found', 'Device not found.');
    this.cancelRetry(id);
    const link = this.links.get(id);
    this.links.delete(id);
    this.unreachable.delete(id);
    link?.peer.stop();
    this.deps.bus.emit('device.upserted', this.view(next));
  }

  /** Called once at startup, after the peer listener is up: connects every linked PC. */
  start(): void { this.updateSelf({ caps: { wakeKey: wakeKey(this.deps.db, this.deps.clock.now()).pub } }); this.reconnect(); }

  /**
   * Dials every linked PC without a live link (event-driven, never a timer). A live link is the keepalive's to judge;
   * if it closes within TRIGGER_MS, the larger id retries it once too (`triggeredAt`), after the smaller id's first step.
   */
  reconnect(): void {
    if (this.closed) return;
    for (const record of this.repo.list({ kinds: ['pc'] })) {
      if (!this.linkable(record)) continue;
      const link = this.links.get(record.id);
      if (link && !link.peer.channel.closed) link.triggeredAt = this.deps.clock.now();
      else this.redial(record.id);
    }
  }

  /** A PC was just added: the joiner dials at once; the inviter waits for that dial and retries after the first step. */
  linked(deviceId: string, side: 'joiner' | 'inviter'): void {
    if (this.closed || this.online(deviceId)) return;
    this.unreachable.delete(deviceId);
    this.cancelRetry(deviceId);
    if (side === 'joiner') { void this.connect(deviceId).catch(() => undefined); return; }
    this.emit(deviceId); // connecting
    this.scheduleRetry(deviceId);
  }

  close(): void { this.closed = true; this.retries.clear(); for (const link of this.links.values()) link.peer.stop(); this.links.clear(); }

  // ---------------------------------------------------------------- connections

  /** Server side of `/peer` (the HTTP server, the peer listener or a meeting-server tunnel); undefined: the other link stays (race). */
  async accept(socket: SocketLike, expect?: string): Promise<string | undefined> { // expect: only this PC (pc-rtc.ts)
    const channel = await acceptSecure(socket, this.signer(), async (peerPub, claimedId, rows) => {
      const known = () => { const record = this.repo.byFingerprint(fingerprintOf(peerPub)); return record && this.linkable(record) && record.publicKey === b64url(peerPub) && (!expect || record.fingerprint === expect) ? record.id : undefined; };
      return known() ?? (!expect && rows.length && await this.company?.admit(rows, b64url(peerPub), claimedId) ? known() : undefined); // P5: a PC unknown here, by its signed row
    }); (socket as { trusted?: () => void }).trusted?.(); // a data channel (rtc-socket.ts) lifts its pre-handshake caps
    const peer = this.peerOf(channel.peerId, channel);
    return this.attach(channel.peerId, peer, channel.peerId) === peer ? channel.peerId : undefined;
  }

  /** Returns a live connection to a linked PC, dialing it if needed. */
  connect(deviceId: string): Promise<RpcPeer> {
    const live = this.links.get(deviceId);
    if (live && !live.peer.channel.closed) return Promise.resolve(live.peer);
    const inflight = this.dialing.get(deviceId);
    if (inflight) return inflight;
    const record = this.repo.get(deviceId);
    if (this.closed || !record || !this.linkable(record)) return Promise.reject(notLinked(deviceId));
    const attempt = this.dial(record).then(
      (peer) => { this.dialing.delete(deviceId); return peer; },
      (error: unknown) => {
        this.dialing.delete(deviceId);
        if (error instanceof WorkforceError && error.code === 'unavailable') {
          const was = this.unreachable.has(deviceId);
          this.unreachable.add(deviceId);
          if (!was) this.emit(deviceId); // B-087: a PC already offline is not announced again on every retry
          // the other PC unlinked this one – or, right after linking, has not stored this one yet (one more dial)
          if (error.details?.refused) this.retries.refused(deviceId, this.repo.get(deviceId)?.pairedAt, this.deps.clock.now());
          else this.scheduleRetry(deviceId);
        }
        throw error;
      },
    );
    this.dialing.set(deviceId, attempt);
    if (!this.unreachable.has(deviceId)) this.emit(deviceId); // connecting (B-087: a PC already offline stays offline while redialed)
    return attempt;
  }

  /**
   * Direct first: every stored and meeting-seen address is opened at once and the first socket that
   * opens runs the handshake; else WebRTC agreed on through the meeting server; else a tunnel through it. `refused`: a socket opened and
   * the other PC closed it before answering the handshake – it does not accept this PC.
   */
  private async dial(record: DeviceRecord): Promise<RpcPeer> {
    const deviceId = record.id;
    const direct = directAddresses(record.addresses, this.meeting?.addresses(record) ?? [], this.repo.get(this.deps.identity.deviceId)?.addresses ?? []); // never this PC's own (B-087)
    const routes: Array<() => Promise<SocketLike>> = [];
    if (direct.length) routes.push(() => firstOpen(direct.map((address) => () => this.deps.dial(address, record.fingerprint))));
    routes.push(() => this.meeting?.rtc?.(record) ?? Promise.reject(new Error('no direct path')), () => this.meeting?.tunnel(record) ?? Promise.reject(new Error('not at the meeting server')));
    const live = () => { const link = this.links.get(deviceId); return link && !link.peer.channel.closed ? link.peer : undefined; };
    const result = await openChannel(routes, this.signer(), record.fingerprint, () => Boolean(live()));
    if ('stale' in result) {
      const peer = live();
      if (peer) return peer; // the link the other PC dialed meanwhile stays
    } else if ('channel' in result) {
      const peer = this.attach(deviceId, this.peerOf(deviceId, result.channel), this.deps.identity.deviceId);
      if (peer.channel === result.channel) this.deps.log.info('peer dialed', { deviceId }); // accepted links log 'peer connected' (http/peer.ts)
      return peer;
    }
    const { refused, error } = 'stale' in result ? { refused: false, error: new Error('the link that came up meanwhile closed again') } : result;
    // A refusal is rare and ends the retries: worth an info line; a PC that is off fails quietly every 30 s.
    this.deps.log[refused ? 'info' : 'debug']('device dial failed', { deviceId, refused, error: String((error as Error)?.message ?? error) });
    const latest = this.repo.get(deviceId) ?? record;
    const message = `${latest.name} is not reachable (${seenText(latest.lastSeenAt, this.deps.clock.now())}).`;
    throw new WorkforceError('unavailable', message, { details: { deviceId, reachable: false, ...(refused ? { refused } : {}) } });
  }

  /** An RpcPeer for `deviceId`: its link kind reaches the methods registered for that kind. */
  private peerOf(deviceId: string, channel: ConstructorParameters<typeof RpcPeer>[0]): RpcPeer {
    // A2A gate: read for every incoming call against the floor and the link's confirmation now (floor-gate.ts incoming)
    return new RpcPeer(channel, this.gate.incoming(this.methods, () => kindOf(this.repo.get(deviceId)), channel, () => tooOldHere(this.self().name, this.self().caps.version), () => this.self().name));
  }

  private redial(deviceId: string): void {
    this.cancelRetry(deviceId);
    void this.connect(deviceId).catch(() => undefined); // a failure schedules the retry
  }

  /** Makes `peer` the link to `deviceId` and returns the link that stays (see the tie-break). */
  private attach(deviceId: string, peer: RpcPeer, dialer: string): RpcPeer {
    const record = this.repo.get(deviceId);
    if (this.closed || !record || !this.linkable(record)) {
      peer.channel.close();
      throw notLinked(deviceId);
    }
    const now = this.deps.clock.now();
    const current = this.links.get(deviceId);
    if (current && current.peer !== peer && !current.peer.channel.closed) {
      // Both sides dialed at once: each side keeps the link dialed by the smaller id. B-087: once – a second dial of the
      // other PC shows it does not hold that link (live 09.11.: 20 of its dials closed in 10 s while nothing synced).
      const smaller = this.deps.identity.deviceId < deviceId ? this.deps.identity.deviceId : deviceId;
      if (current.dialer === smaller && dialer !== smaller && now - current.at < RACE_MS && !current.raced) {
        current.raced = true;
        peer.channel.close();
        return current.peer;
      }
      current.peer.channel.close();
    }
    const held = this.below(peer); // update-only now: below the floor, or (floor raised) not confirmed yet
    const link: Link = { peer, dialer, at: now };
    this.links.set(deviceId, link);
    this.unreachable.delete(deviceId);
    this.cancelRetry(deviceId);
    if (held && !this.gate.behind(peer.channel)) void this.gate.tell(peer); // A2A gate: a raised floor is this link's first frame; online (the sync's link-up) follows its confirmation
    this.markSeen(deviceId, held ? 'offline' : 'online'); // an update-only link is seen, never online (floor.ts)
    if (held) this.deps.log.info('update-only link (below the version floor, or not confirmed yet)', { deviceId, version: peer.channel.peerVersion.app ?? record.caps.version ?? 'unknown' });
    peer.channel.onClose((code, why) => {
      if (this.links.get(deviceId) !== link) return;
      this.links.delete(deviceId);
      this.unreachable.add(deviceId);
      this.markSeen(deviceId, 'offline');
      // B-087: the close a trigger led to gets one retry on the larger id too – after this PC slept, the other PC may sit
      // in its 30 s backoff (the probe that redialed at once is gone). At 5 s: when the smaller id saw the close as well,
      // its own 1 s dial comes first and its link cancels this one, so both PCs never dial at once.
      const keeps = this.keeps(deviceId);
      const once = !keeps && link.triggeredAt !== undefined && this.deps.clock.now() - link.triggeredAt < TRIGGER_MS;
      if (!this.closed) this.deps.log.info('peer link closed', { deviceId, code, retries: keeps || once, ...why }); // why: a socket error's cause (channel.ts)
      if (keeps || once) this.retries.schedule(deviceId, keeps ? 0 : TRIGGER_STEP);
    });
    void peer.call('device.caps', null, { timeoutMs: 10_000 }).then(
      (caps) => { if (caps && typeof caps === 'object') { this.repo.patch(deviceId, { caps: caps as DeviceCaps }); this.emit(deviceId); } }, // F25: windows and main hear its caps (its version)
      () => undefined,
    );
    this.sendAddresses(deviceId);
    return peer;
  }

  /** `device.addresses` from an authenticated linked PC (reach.ts addressesPatch); a change of its caps is announced. */
  private received(params: unknown, from: string): { ok: true } {
    const record = this.repo.get(from);
    const patch = record && this.linkable(record) ? addressesPatch(record, params) : {};
    if (patch.addresses || patch.caps) this.repo.patch(from, patch);
    if (patch.caps) this.emit(from);
    return { ok: true };
  }

  private sendAddresses(deviceId: string): void {
    const addresses = this.selfInfo().addresses;
    const caps = this.self().caps; // with them, so a phone that attaches here shows on that PC too (phone/linked.ts)
    const peer = this.links.get(deviceId)?.peer;
    void peer?.call(ADDRESSES_METHOD, { addresses, caps }, { timeoutMs: 10_000 }).catch(() => undefined);
  }

  /** A linked PC this mesh connects to: not revoked, not this PC, not a colleague's (P5: unlinked until P6). */
  private linkable(record: DeviceRecord): boolean {
    return record.kind === 'pc' && !record.self && !record.revokedAt && record.status !== 'revoked' && record.status !== 'pairing' && record.joinedAs !== 'colleague';
  }

  /** The side with the smaller deviceId keeps the link: it alone retries after a close or failure – both do in a row's first minute. */
  private keeps(deviceId: string): boolean {
    const record = this.closed ? undefined : this.repo.get(deviceId);
    if (!record || !this.linkable(record)) return false;
    return this.deps.identity.deviceId < deviceId || pairedWithin(record.pairedAt, this.deps.clock.now(), FRESH_MS);
  }

  private scheduleRetry(deviceId: string): void { if (this.keeps(deviceId)) this.retries.schedule(deviceId); }
  private cancelRetry(deviceId: string): void { this.retries.cancel(deviceId); }

  private markSeen(deviceId: string, status: 'online' | 'offline'): void {
    if (this.repo.patch(deviceId, { status, lastSeenAt: this.deps.clock.now(), ...(status === 'online' ? { away: undefined } : {}) })) this.emit(deviceId); // back: its goodbye is over
  }

  emit(deviceId: string): void { const record = this.repo.get(deviceId); if (record) this.deps.bus.emit('device.upserted', this.view(record)); } // as clients see it – a phone's link change too (connect.ts)

  private view(record: DeviceRecord): Device { // G: the connection now (link-quality.ts); P2: below the floor, with its version; P4: whose it is
    const userName = record.user === undefined ? undefined : this.deps.userName?.(record.user);
    const device = withLink(publicDevice({ ...record, status: this.statusOf(record), ...(userName ? { userName } : {}) }));
    return this.outdated(record.id) ? { ...device, outdated: record.caps.version ? { version: record.caps.version } : {} } : device;
  }

  /** The link to `deviceId` is up and below the floor (shown as outdated, with its version). */
  private outdated(deviceId: string): boolean { const link = this.links.get(deviceId); return Boolean(link && !link.peer.channel.closed && this.gate.behind(link.peer.channel)); }

  /** The link to `deviceId` is up and update-only: the other PC is below the floor, or has not confirmed it. */
  private updateOnly(deviceId: string): boolean { const link = this.links.get(deviceId); return Boolean(link && !link.peer.channel.closed && this.below(link.peer)); }

  private statusOf(record: DeviceRecord): Device['status'] {
    if (record.revokedAt) return 'revoked';
    if (record.self) return 'online';
    if (record.kind !== 'pc') return record.status;
    if (this.online(record.id)) return 'online';
    if (this.updateOnly(record.id)) return 'offline';
    return this.unreachable.has(record.id) ? 'offline' : 'connecting'; // B-087: offline while redialed, no flip per retry
  }

  private signer() { const id = this.deps.identity; const app = this.repo.get(id.deviceId)?.caps.version; return { deviceId: id.deviceId, publicKey: id.publicKey, sign: (data: Uint8Array) => id.sign(data), ...(app ? { app } : {}), rows: this.company?.rows() ?? [] }; } // P2: `app`; P5: my rows
}
