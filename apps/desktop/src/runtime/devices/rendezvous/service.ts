// The meeting server (settings.devices.relay; self-hosted services/remote-relay): how linked PCs that
// cannot reach each other directly find each other, and how "Enter a code" reaches a device of a company.
// Direct first: the mesh dials the stored addresses together with the address the server saw the
// other PC on (its public IP and peer port – a fixed IP or a forwarded port answers there); only
// when none of them answers does a tunnel through the server carry the unchanged peer channel. A linked PC coming
// online at the server is dialed by both sides (the smaller id at once, the larger one backoff step behind – or both at
// once while the two never linked yet, P5: a device accepted elsewhere knows me before I know it; an event, no polling). Pairing requests to a device found by
// a code travel sealed through the server (`relay:<fingerprint>` routes); the person there still accepts with the code. A
// lookup while the server is still connecting (a cold start) waits once for it, until its signal ends.
// Presence: devices that pin each other, and (identity-sync P5, protocol 2) every device of my company – registered with
// this device's certificate, the Personal IDs it answers for and the removed fingerprints (runtime/company relay()), so a
// removed device gets no presence. Phone apps are pinned for as long as their device row exists; their tunnels go to the
// phone bridge, never into the PC mesh – an unknown device's tunnel goes where its hello's row says (phone or PC), and
// that side checks the row (company/trust.ts). F29 stage 1: the Android app's channel goes straight to the peer
// listener whenever one of my addresses answers; the state names each phone's bytes direct and through the server today
// (phone-traffic.ts), and a removed phone's direct channels end after the same drain as its pin.
// Owns: the mesh hook, the request route, the relay client and its state.
// Never: links a PC, or talks to a server the person did not configure.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Bus } from '../../bus.ts';
import type { Clock, Logger } from '../../contracts.ts';
import type { Db } from '../../db/database.ts';
import { mediaRelayLogin, type MediaRelayLogin } from '../../../shared/model/media-relay.ts';
import type { RelayState } from '../../../shared/model/relay.ts';
import { relayAddress } from '../../../shared/model/relay.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { realTimers } from '../../flow/timers.ts';
import { MEETING_OFF, MEETING_UNREACHABLE, type Found } from '../../remote/find.ts';
import type { SocketLike } from '../channel.ts';
import type { DeviceIdentity } from '../identity.ts';
import { fingerprintOf, fromB64url } from '../keys.ts';
import type { DeviceMesh, Timers } from '../mesh.ts';
import { DEVICE_ID } from '../pair-proof.ts';
import { DevicesRepo, type DeviceRecord } from '../repo.ts';
import { relayPhone, type PhoneBridge } from './phone.ts';
import { PcRtc, pcOffer } from './pc-rtc.ts';
import { RelayClient, type RelayClientDeps, type RelayCompany } from './relay-client.ts';
import { HeldSocket, helloKind } from './held-socket.ts';
import { carriedIn, hearCarried, type Carried } from './carry.ts';
import type { Tunnel } from '../../../shared/link/index.ts';

/** Pins a device may hold at the server (services/remote-relay MAX_PEERS). */
const MAX_PEERS = 64;
export const RELAY_PREFIX = 'relay:';
const WHO_TIMEOUT_MS = 5_000;
const PHONE_DRAIN_MS = 2_000;
/** A read that failed is tried again this often; what the server was told before stands for so many tries at the most. */
export const UNREAD_RETRY_MS = 10_000;
const UNREAD_TRIES = 6;
/** The end of a removed PC's pin is waited for in steps of at most a day: a timer holds 24.8 days, a pin lasts longer. */
export const PINS_LOOK_MS = 86_400_000;

export type PostOptions = { timeoutMs: number; signal?: AbortSignal };

export interface MeetingDeps {
  db: Db;
  bus: Bus;
  log: Logger;
  clock: Clock;
  identity: Pick<DeviceIdentity, 'deviceId' | 'fingerprint' | 'publicKey' | 'sign'>;
  mesh: Pick<DeviceMesh, 'setMeeting' | 'accept' | 'online' | 'cameOnline'>;
  /** The connect flow: what this PC answers to a sealed request (remote/service.ts). */
  remote: { handle(body: Record<string, unknown>, from: { address?: string }): Promise<unknown>; wellKnown(): { deviceId: string; name: string; fingerprint: string }; kinds: ReadonlySet<string> };
  /** settings.devices.relay (undefined/empty = off). */
  relayUrl(): string | undefined;
  /** This PC accepts connection requests (settings.devices.findable). */
  findable(): boolean;
  /** The peer listener's port while it listens, and the one the router gave it (the server builds this PC's public address from them). */
  port(): number | undefined;
  outsidePort?(): number | undefined;
  timers?: Timers;
  socket?: RelayClientDeps['socket'];
  addresses?: RelayClientDeps['addresses'];
  /** Phone apps over the server: their tunnels (F29: and their traffic, direct and through the server; P5: an unknown one by its row). */
  phones?: Pick<PhoneBridge, 'accept' | 'closeAll'> & Partial<Pick<PhoneBridge, 'counts' | 'onChange' | 'prune' | 'acceptUnknown'>>;
  /** identity-sync P5: what protocol 2 registers (runtime/company relay()) and when it changes; absent: pins only. */
  company?: { relay(): RelayCompany; onChange(listener: () => void): () => void; pins?(): { fp: string; pub: string; until: number }[] }; // pins: PCs removed lately, each until its time (company/removed.ts)
  /** 18.11.2026: the STUN servers for PC ↔ PC over WebRTC (settings.devices.stun; undefined while devices.rtc is off).
   * Absent: linked PCs in other networks go through a tunnel only. */
  stun?(): readonly string[] | undefined;
  /** 22.12.2026: a leave brought here by a device this PC has no link to (carry.ts): whether it is kept (runtime/company takeCarried). */
  carried?(carried: Carried, answered: Promise<void>): Promise<boolean>;
}

/** What the server is told about this PC, each part read on its own (stillTold). */
interface Told { pinned: DeviceRecord[]; removed: { fp: string; pub: string; until: number }[]; findable: boolean; company: RelayCompany | undefined }
const NOTHING: Told = { pinned: [], removed: [], findable: false, company: undefined };

const linkedPc = (record: DeviceRecord | undefined): record is DeviceRecord =>
  Boolean(record && record.kind === 'pc' && !record.self && !record.revokedAt && record.status !== 'revoked' && record.publicKey);

export class Meeting {
  private readonly deps: MeetingDeps;
  private readonly repo: DevicesRepo;
  readonly relay: RelayClient;
  /** Box keys of devices found by a code (sealed requests go to them), and the code each was found under. */
  private readonly boxes = new Map<string, string>();
  private readonly foundBy = new Map<string, string>();
  private offs: Array<() => void> = [];
  private lastState = '';
  /** Phones pinned at the last sync, and removed ones still pinned for PHONE_DRAIN_MS. */
  private phonePins = new Map<string, string>();
  private readonly leaving = new Map<string, string>();
  /** What the server was told last on this connection, which parts could not be read since, and the next try (readAgain). */
  private told: Told = NOTHING;
  private readonly unread = new Set<keyof Told>();
  private readonly timers: Timers;
  private again?: unknown;
  /** The next look at the removed PCs' pins (removedPins). */
  private pinsEnd?: unknown;
  private tries = 0;
  private stopped = false;
  /** Lookups waiting for the server connection (woken by its state changes). */
  private readonly waiters = new Set<() => void>();

  /** 18.11.2026: PC ↔ PC over WebRTC (rendezvous/pc-rtc.ts). */
  private readonly pcRtc?: PcRtc;

  constructor(deps: MeetingDeps) {
    this.deps = deps;
    this.timers = deps.timers ?? realTimers;
    const stun = deps.stun;
    if (stun) {
      this.pcRtc = new PcRtc({
        log: deps.log, stun,
        tunnel: (fp) => (this.relay.online(fp) ? this.relay.open(fp) : undefined),
        accept: (socket, fp) => deps.mesh.accept(socket, fp, 'rtc'),
      });
    }
    this.repo = new DevicesRepo(deps.db);
    this.relay = new RelayClient({
      identity: deps.identity, log: deps.log, timers: deps.timers, socket: deps.socket, addresses: deps.addresses,
      events: {
        changed: () => this.changed(),
        // A new connection says only what can be read now: an old certificate or removed list would show this PC to a removed device again.
        hello: () => { this.told = NOTHING; this.syncPeers(); },
        presence: (fp, online) => this.presence(fp, online),
        incoming: (tunnel) => this.incoming(tunnel),
        pair: (from, body, source) => this.pairIn(from, body, source),
      },
    });
  }

  start(): void {
    const { bus, mesh } = this.deps;
    mesh.setMeeting({
      addresses: (record) => this.relay.addresses(record.fingerprint),
      rtc: (record) => this.pcRtc?.dial(record.fingerprint), fresh: (record) => this.pcRtc?.fresh(record?.fingerprint),
      tunnel: (record) => (this.relay.online(record.fingerprint) ? this.relay.open(record.fingerprint) : undefined),
    });
    this.offs.push(
      this.deps.company?.onChange(() => { this.syncPeers(); this.configure(); }) ?? (() => undefined), // configure: a removed PC is off the server
      bus.on('settings.updated', () => { this.syncPeers(); this.configure(); }),
      bus.on('device.upserted', () => this.syncPeers()),
      this.deps.phones?.onChange?.(() => this.changed()) ?? (() => undefined),
    );
    this.syncPeers();
    this.configure();
  }

  stop(): void {
    this.stopped = true;
    if (this.again !== undefined) this.timers.clear(this.again);
    if (this.pinsEnd !== undefined) this.timers.clear(this.pinsEnd);
    this.again = this.pinsEnd = undefined;
    for (const off of this.offs.splice(0)) off();
    this.deps.mesh.setMeeting(undefined);
    this.relay.stop();
  }

  /** Host resume/unlock: the server connection may have died while asleep. */
  nudge(): void { this.relay.nudge(); }

  /** This PC's addresses changed (devices/net-change.ts): a connection on an address that left ends now, else it is probed. */
  networkChanged(): void { this.relay.networkChanged(); }

  /** The peer listener moved, or the router gave or took its opening: the server learns the new port, and tells who it told the old one. */
  portChanged(): void { this.syncPeers(); }

  state(): RelayState {
    const relay = this.relay.state();
    const ids = (fps: string[]) => fps.map((fp) => this.repo.byFingerprint(fp)).filter(linkedPc).map((record) => record.id);
    const phones = (this.deps.phones?.counts?.() ?? []).flatMap((count) => {
      const record = this.repo.get(count.deviceId);
      return relayPhone(record) ? [{ ...count, name: record.name }] : [];
    });
    return {
      status: relay.status, ...(relay.url ? { url: relay.url } : {}), ...(relay.error && relay.status !== 'connected' ? { error: relay.error } : {}), ...(relay.held ? { held: relay.held } : {}),
      peersOnline: ids(relay.online).length, relayed: ids(relay.tunnels), ...(phones.length ? { phones } : {}),
      ...(meet() ? { meet: meet() } : {}),
    };
  }

  /** A login at the server's media relay for a call of this PC (an error: it has none, or none now). */
  async mediaRelay(): Promise<MediaRelayLogin> {
    const login = mediaRelayLogin(await this.relay.turn());
    if (!login) throw new WorkforceError('unavailable', 'The meeting server has no media relay.');
    return login;
  }

  /**
   * "Enter a code" through the server: the devices accepting requests under it, each with its certificate (remote/find.ts
   * checks that it proves the code; names are never sent to the server). Off, or not connected before `signal` ends:
   * 'unavailable' with the reason find.ts shows (MEETING_OFF / MEETING_UNREACHABLE).
   */
  async find(code: string, signal: AbortSignal): Promise<Found[]> {
    if (!(await this.connected(signal))) throw new WorkforceError('unavailable', this.relay.state().status === 'off' ? MEETING_OFF : MEETING_UNREACHABLE);
    const out: Found[] = [];
    for (const entry of await this.relay.find(code, signal)) {
      if (entry.cert === undefined) continue; // a device of no company (an older one) answers no code
      this.boxes.set(entry.fp, entry.box);
      this.foundBy.set(entry.fp, code);
      const who = await this.relay.request(entry.fp, entry.box, { op: 'wellKnown' }, { timeoutMs: WHO_TIMEOUT_MS, signal }).catch(() => undefined) as Record<string, unknown> | undefined;
      if (!who || who.ok !== true || who.fingerprint !== entry.fp || typeof who.deviceId !== 'string' || !DEVICE_ID.test(who.deviceId)) continue;
      out.push({ deviceId: who.deviceId, name: typeof who.name === 'string' ? who.name.slice(0, 60) : '', fingerprint: entry.fp, pub: entry.pub, addresses: [`${RELAY_PREFIX}${entry.fp}`], cert: entry.cert, ...(entry.as !== undefined ? { as: entry.as } : {}) });
    }
    return out;
  }

  /** A connect request step to `relay:<fingerprint>`; a stale box key (the PC reconnected) is looked up once more. */
  async post(address: string, body: unknown, options: PostOptions): Promise<unknown> {
    const fp = address.slice(RELAY_PREFIX.length);
    let box = this.boxes.get(fp) ?? (await this.lookup(fp, options.signal));
    if (!box) throw new Error('The other PC is not at the meeting server.');
    try {
      return await this.relay.request(fp, box, { op: 'pair', body }, options);
    } catch (error) {
      if (!String((error as Error)?.message).includes('(stale)')) throw error;
      box = await this.lookup(fp, options.signal);
      if (!box) throw error;
      return this.relay.request(fp, box, { op: 'pair', body }, options);
    }
  }

  // ---------------------------------------------------------------- internals

  /** True once the server connection is up; false when it is off or `signal` ends first (one wait, no polling). */
  private connected(signal: AbortSignal): Promise<boolean> {
    const status = () => this.relay.state().status;
    if (status() === 'connected') return Promise.resolve(true);
    if (status() === 'off' || signal.aborted) return Promise.resolve(false);
    this.relay.nudge(); // a reconnect waiting out its pause tries now
    return new Promise((resolve) => {
      const check = () => {
        const now = status();
        if (now !== 'connected' && now !== 'off' && !signal.aborted) return;
        this.waiters.delete(check);
        signal.removeEventListener('abort', check);
        resolve(now === 'connected');
      };
      this.waiters.add(check);
      signal.addEventListener('abort', check, { once: true });
    });
  }

  private async lookup(fp: string, signal?: AbortSignal): Promise<string | undefined> {
    const code = this.foundBy.get(fp);
    const entries = code ? await this.relay.find(code, signal).catch(() => []) : [];
    const box = entries.find((entry) => entry.fp === fp)?.box;
    if (box) this.boxes.set(fp, box);
    return box;
  }

  /**
   * A linked PC came online at the server: both sides dial unless a link is up (mesh cameOnline – the smaller id now, the
   * larger one step behind; P5: either now while the two never linked, a device accepted elsewhere may know me first). A phone's
   * own server link coming and going is one line: F25 p14 (1.12.2026) showed 39 tunnel ends in 116 s, and only this line
   * tells a phone whose whole server link cycles from one whose tunnels alone end.
   */
  private presence(fp: string, online: boolean): void {
    const record = this.known(fp);
    const phone: DeviceRecord | undefined = record; // its own name, so the phone check does not narrow `record` below
    if (relayPhone(phone)) { this.deps.log.info('phone at the meeting server', { deviceId: phone.id, online }); return; }
    if (!online) return;
    if (linkedPc(record)) this.deps.mesh.cameOnline(record.id, Boolean(record.lastSeenAt));
  }

  /** The row of `fp`; undefined also while it cannot be read: a line that ends goes on to its next connection (5.1.9). */
  private known(fp: string): DeviceRecord | undefined {
    try { return this.repo.byFingerprint(fp); } catch { return undefined; }
  }

  private incoming(tunnel: Tunnel): void {
    const phone = this.repo.byFingerprint(tunnel.peer);
    const phones = this.deps.phones;
    const refused = (what: string) => (error: unknown) => { this.deps.log.debug(`${what} refused`, { error: String((error as Error)?.message ?? error) }); tunnel.close(); };
    if (relayPhone(phone)) {
      if (!phones) { tunnel.close(); return; }
      void phones.accept(tunnel as SocketLike, phone).catch(refused('phone tunnel'));
      return;
    }
    const accept = (socket: SocketLike) => void this.deps.mesh.accept(socket, undefined, 'tunnel').catch(refused('meeting tunnel'));
    // The first frame decides – 18.11.2026: an offer for a direct path (pc-rtc.ts); P5: a device unknown here goes where
    // its hello's row says (a phone to the bridge, which checks the row like the mesh does); else the PC handshake.
    const held = new HeldSocket(tunnel);
    let first = true;
    tunnel.onMessage((data, isText) => {
      if (!first) return;
      first = false;
      const offer = this.pcRtc ? pcOffer(data, isText) : undefined;
      if (offer) { this.pcRtc!.answer(tunnel, tunnel.peer, offer); return; }
      const carried = this.deps.carried ? carriedIn(data, isText) : undefined; // 22.12.2026: a leave from a PC that has the company no more
      if (carried) { void hearCarried(tunnel, carried, (value, answered) => this.deps.carried!(value, answered)); return; }
      held.start(data, isText);
      if (!phone && phones?.acceptUnknown && helloKind(data, isText) === 'phone') void phones.acceptUnknown(held).catch(refused('unknown phone tunnel'));
      else accept(held);
    });
  }

  private syncPeers(): void {
    const phonesOn = Boolean(this.deps.phones);
    const pinned = this.stillTold('pinned', () => this.repo.list({ kinds: ['pc', 'phone'] }).filter((record) => linkedPc(record) || (phonesOn && relayPhone(record))));
    const listed = !this.unread.has('pinned'); // a list that cannot be read removes no phone
    const peers = pinned.map((record) => ({ fp: record.fingerprint, pub: record.publicKey! }));
    // A removed phone stays pinned for a moment, so its open sockets still hear why they close (4403 "removed").
    const phones = new Map(pinned.filter((record) => relayPhone(record)).map((record) => [record.fingerprint, record.publicKey!]));
    const leaving = phonesOn && listed ? [...this.phonePins].filter(([fp]) => !phones.has(fp)) : [];
    if (listed) this.phonePins = phones;
    if (!phonesOn) this.leaving.clear();
    for (const [fp, pub] of leaving) this.leaving.set(fp, pub);
    for (const [fp, pub] of this.leaving) if (!phones.has(fp)) peers.push({ fp, pub });
    const removed = this.removedPins();
    peers.push(...removed.filter((pin) => !peers.some(({ fp }) => fp === pin.fp)).map(({ fp, pub }) => ({ fp, pub }))); // last: MAX_PEERS cuts them first
    if (leaving.length) {
      const done = () => { for (const [fp] of leaving) this.leaving.delete(fp); this.deps.phones?.prune?.(); this.syncPeers(); };
      if (this.deps.timers) this.deps.timers.set(done, PHONE_DRAIN_MS); else setTimeout(done, PHONE_DRAIN_MS).unref?.();
    }
    let port: number | undefined; let outside: number | undefined;
    try { port = this.deps.port(); outside = this.deps.outsidePort?.(); } catch { port = undefined; }
    const findable = this.stillTold('findable', () => this.deps.findable());
    const company = this.stillTold('company', () => this.deps.company?.relay());
    this.told = { pinned, removed, findable, company };
    this.readAgain();
    this.relay.setPeers(peers.slice(0, MAX_PEERS), findable, port, company?.cert ? company : undefined, outside);
    this.changed();
  }

  /**
   * 5.1.9: a read that fails is no answer. The server goes on with what it was told last: "not findable" or no certificate
   * would take this PC off the list for every device outside the home. One line in the log until the read works again.
   * The old answer is a short bridge only: a new connection does not repeat it (hello), and readAgain ends it.
   */
  private stillTold<K extends keyof Told>(what: K, read: () => Told[K]): Told[K] {
    try {
      const value = read();
      this.unread.delete(what);
      return value;
    } catch (error) {
      if (!this.unread.has(what)) this.deps.log.warn(`meeting server keeps what it was told: ${what} could not be read`, { error: String(error) });
      this.unread.add(what);
      return this.told[what];
    }
  }

  /**
   * What could not be read is read again by itself, so it never waits for the next event. After UNREAD_TRIES the old answer
   * ends: the server keeps a certificate for as long as the connection lasts, so a new connection starts without it.
   */
  private readAgain(): void {
    if (!this.unread.size) {
      if (this.again !== undefined) this.timers.clear(this.again);
      this.again = undefined;
      this.tries = 0;
      return;
    }
    if (this.again !== undefined || this.stopped) return;
    this.again = this.timers.set(() => {
      this.again = undefined;
      this.tries++;
      this.syncPeers();
      const held = (what: keyof Told) => { const value = this.told[what]; return Array.isArray(value) ? value.length > 0 : Boolean(value); };
      if (this.tries >= UNREAD_TRIES && [...this.unread].some(held)) this.relay.renew();
    }, UNREAD_RETRY_MS);
  }

  /** The removed PCs that are waited for now. Nothing changes on the day one of them ends, so that end is looked at by itself. */
  private removedPins(): Told['removed'] {
    const now = this.deps.clock.now();
    const pins = this.stillTold('removed', () => this.deps.company?.pins?.() ?? []).filter((pin) => pin.until > now); // what was told before may have ended since
    if (this.pinsEnd !== undefined) this.timers.clear(this.pinsEnd);
    this.pinsEnd = undefined;
    if (pins.length && !this.stopped) {
      const left = Math.min(...pins.map((pin) => pin.until)) - now;
      this.pinsEnd = this.timers.set(() => { this.pinsEnd = undefined; this.syncPeers(); }, Math.max(1, Math.min(left, PINS_LOOK_MS)));
    }
    return pins;
  }

  private configure(): void {
    let url: string | undefined;
    try { url = relayAddress(this.deps.relayUrl() ?? ''); } catch { url = undefined; }
    this.relay.configure(url);
  }

  /**
   * A sealed message from a device that found this one by a code (Company ID, My ID) or its key: who this PC is (id, name,
   * fingerprint), or a connect request step. It counts under the server's source tag, and a
   * request's device key must be the key that sent it through the server.
   */
  private async pairIn(from: string, value: unknown, source: string | undefined): Promise<unknown> {
    const message = value as { op?: unknown; body?: unknown };
    const refuse = (code: string, text: string) => ({ ok: false, error: { code, message: text } });
    if (!this.findable()) return refuse('forbidden', 'This PC does not accept connection requests.');
    if (message?.op === 'wellKnown') {
      const { deviceId, name, fingerprint } = this.deps.remote.wellKnown();
      return { ok: true, deviceId, name, fingerprint };
    }
    const body = message?.body as { kind?: unknown; device?: { pub?: unknown } } | null;
    const kind = body?.kind;
    if (message?.op !== 'pair' || typeof kind !== 'string' || !this.deps.remote.kinds.has(kind)) return refuse('bad_request', 'Not a connect request.');
    if (kind === 'remote1' && !keyOf(body?.device?.pub, from)) return refuse('bad_request', 'The request does not come from the PC it names.');
    return this.deps.remote.handle(message.body as Record<string, unknown>, { address: `${RELAY_PREFIX}${source ?? 'unknown'}` });
  }

  private findable(): boolean {
    try { return this.deps.findable(); } catch { return false; }
  }

  private changed(): void {
    for (const wake of [...this.waiters]) wake();
    let state: RelayState;
    try { state = this.state(); } catch { return; } // rows that cannot be read stop neither a reconnect nor readAgain; the next change says it
    const text = JSON.stringify(state);
    if (text === this.lastState) return;
    this.lastState = text;
    try { this.deps.bus.emit('relay.updated', state); } catch (error) { this.deps.log.warn('meeting server state not sent', { error: String(error) }); }
  }
}

/** True when `pub` (base64url Ed25519) is the key with fingerprint `fp`. */
function keyOf(pub: unknown, fp: string): boolean {
  if (typeof pub !== 'string' || pub.length > 64) return false;
  const raw = fromB64url(pub);
  return raw.length === 32 && fingerprintOf(raw) === fp;
}

let shipped: { program: string; file: string } | null | undefined;
/** 18.11.2026: app/meet.mjs beside this runtime bundle (app.asar.unpacked when packaged) and the program that runs it
 * as Node (ELECTRON_RUN_AS_NODE) – the own meeting server Settings offers; undefined when the build has none. */
function meet(): { program: string; file: string } | undefined {
  if (shipped === undefined) {
    let file = '';
    try { file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'meet.mjs').replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2'); } catch { /* no file URL */ }
    shipped = file && existsSync(file) ? { program: process.execPath, file } : null;
  }
  return shipped ?? undefined;
}
