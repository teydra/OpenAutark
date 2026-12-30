// Tells the devices that were off when their person left a company on all of them (22.12.2026, 2.1.118): the parcels this PC
// wrote down (runtime/company/parcels.ts) are delivered by any Autark that runs on it, whatever company it is – the one that
// was left is gone here. For each parcel one quiet connection to that company's meeting server, with the parcel's one-purpose
// key and certificate: a PC of the parcel that comes online there gets the leave over a direct secure channel (carry.ts); a phone finds
// this caller as a device of its company when no PC it knows is online, and after the usual handshake hears
// {t:'left', left} and answers {t:'leftHeard'}. Each one that answered is told no more, and with the last the connection ends.
// 29.12.2026: the PCs of a parcel hear it over the public relays too (courier-way.ts); whichever way comes first ends the other.
// Several companies of this PC may run at once: a lock file held open (SQLite, gone with its process) lets one of them carry.
// Owns: these connections, the lock and the pauses between tries. Never: links a device, answers a pairing request, serves
// a phone, or decides what a leave does.

import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AppInfo } from '../../../shared/api/host-bridge.ts';
import type { Logger } from '../../contracts.ts';
import type { DirectPeer } from './relay-shapes.ts';
import { realTimers } from '../../flow/timers.ts';
import { deliverable, dropParcelsOf, heardBy, parcelNow, partingId, readParcels, type Parcel, type ParcelTarget, type Parting } from '../../company/parcels.ts';
import { acceptSecure, connectSecure, type SocketLike } from '../channel.ts';
import { b64url, fingerprintOf, fromB64url, importPrivate, signEd25519 } from '../keys.ts';
import { meetingAddress } from '../meeting-address.ts';
import type { Timers } from '../mesh.ts';
import type { Finding } from '../finding.ts';
import { LEFT_HEARD, carryFrame } from './carry.ts';
import { CourierWays } from './courier-way.ts';
import { RelayClient, type RelayClientDeps } from './relay-client.ts';

/** How often this PC looks for new parcels and tries a device again that is online and did not answer. */
export const LOOK_MS = 5 * 60_000;
/** How long a device has to answer. */
const ANSWER_MS = 15_000;
/** The longest pause before a device that is online and does not answer is tried again (an older Autark, until it updates). */
const RETRY_MAX_MS = 6 * 60 * 60_000;
const LOCK_FILE = 'courier.lock';

export interface CourierDeps {
  /** Where the parcels lie (parcelsDir); undefined: none on this host. */
  dir: string | undefined;
  companies?: AppInfo['companies'];
  /** The public relays (devices/finding.ts); none: only the meeting server carries. */
  finding?: Finding;
  log: Logger;
  now(): number;
  timers?: Timers;
  socket?: RelayClientDeps['socket'];
}

const errorText = (error: unknown) => String((error as Error)?.message ?? error);

export class Courier {
  private readonly deps: CourierDeps;
  private readonly timers: Timers;
  private readonly trips = new Map<string, Trip>();
  private readonly ways?: CourierWays;
  private off?: () => void;
  private lock?: DatabaseSync;
  private timer?: unknown;
  private stopped = false;

  constructor(deps: CourierDeps) {
    this.deps = deps;
    this.timers = deps.timers ?? realTimers;
    const { dir, finding, companies, log } = deps;
    if (dir && finding) this.ways = new CourierWays({ dir, finding, log, now: () => deps.now(), heard: () => this.look(), ...(companies ? { companies } : {}) });
  }

  start(): void {
    this.off = this.deps.finding?.onChange(() => { this.ways?.close(); this.look(); });
    this.look();
  }

  stop(): void {
    this.stopped = true;
    this.off?.();
    if (this.timer !== undefined) this.timers.clear(this.timer);
    this.end();
  }

  /** The PC woke up or its network changed: the connections are probed. */
  nudge(): void { for (const trip of this.trips.values()) trip.nudge(); }

  /** The company with this key was joined here again: this PC tells nobody any more that it was left. */
  withdrawOf(companyKey: string, keep?: string[]): void {
    if (!this.deps.dir) return;
    dropParcelsOf(this.deps.dir, companyKey, keep); // finishGrant retries a failed withdrawal on the next start
    this.look();
  }

  /** The parcels as they are now: a new one starts out, one that is over ends, and who did not answer is tried again. */
  look(): void {
    const { dir } = this.deps;
    if (this.stopped || !dir) return;
    if (this.timer !== undefined) this.timers.clear(this.timer);
    this.timer = this.timers.set(() => { this.timer = undefined; this.look(); }, LOOK_MS);
    let parcels: Parcel[] = [];
    try { parcels = readParcels(dir, this.deps.now()).filter((parcel) => deliverable(dir, parcel, this.deps.companies)); } catch (error) { this.deps.log.warn('leaves to carry could not be read', { error: errorText(error) }); }
    if (!parcels.length || !this.locked(dir)) { this.end(); return; }
    const open = new Map(parcels.map((parcel) => [partingId(parcel.leave), parcel]));
    for (const [id, trip] of this.trips) if (!open.has(id)) { trip.stop(); this.trips.delete(id); }
    for (const [id, parcel] of open) {
      const trip = this.trips.get(id);
      if (trip) { trip.again(); continue; }
      try { this.trips.set(id, new Trip(dir, parcel, this.deps, () => { this.trips.delete(id); if (!this.trips.size) this.look(); })); } catch (error) {
        this.deps.log.warn('a leave cannot be carried', { error: errorText(error) });
      }
    }
    this.ways?.look(parcels);
  }

  private end(): void {
    this.ways?.close();
    for (const trip of this.trips.values()) trip.stop();
    this.trips.clear();
    try { this.lock?.close(); } catch { /* closed already */ }
    this.lock = undefined;
  }

  /** Whether this Autark is the one on this PC that carries (see the header). */
  private locked(dir: string): boolean {
    if (this.lock) return true;
    let db: DatabaseSync | undefined;
    try {
      db = new DatabaseSync(path.join(dir, LOCK_FILE), { timeout: 0 });
      db.exec('BEGIN EXCLUSIVE');
      this.lock = db;
      return true;
    } catch { // another Autark here holds it: that one carries
      try { db?.close(); } catch { /* never opened */ }
      return false;
    }
  }
}

/** One parcel on its way. */
class Trip {
  private readonly dir: string;
  private readonly leave: Parting;
  private readonly deps: CourierDeps;
  private readonly key: { priv: ReturnType<typeof importPrivate>; pub: Buffer };
  private readonly relay: RelayClient;
  private readonly over: () => void;
  /** The devices still to be told, by the fingerprint of their key. */
  private to: Map<string, ParcelTarget>;
  /** Tries of a device that is online and did not answer: how many, and when the next one is due. */
  private readonly tries = new Map<string, { n: number; at: number }>();
  private readonly busy = new Set<string>();

  constructor(dir: string, parcel: Parcel, deps: CourierDeps, over: () => void) {
    this.dir = dir;
    this.leave = parcel.leave;
    this.deps = deps;
    this.over = over;
    this.to = byFingerprint(parcel.to);
    this.key = { priv: importPrivate(parcel.key.pkcs8), pub: fromB64url(parcel.key.pub) };
    this.relay = new RelayClient({
      identity: { publicKey: this.key.pub, sign: (data) => this.sign(data) }, log: deps.log, timers: deps.timers, socket: deps.socket,
      events: {
        changed: () => undefined,
        presence: (fp, online) => { if (online) void this.tell(fp); },
        incoming: (tunnel) => void this.serve(tunnel).catch((error: unknown) => { this.deps.log.debug('a phone did not hear a leave', { error: errorText(error) }); tunnel.close(); }),
        pair: async () => ({ ok: false, error: { code: 'forbidden', message: 'This device takes no requests.' } }),
      },
    });
    this.relay.setPeers([], false, undefined, { cert: parcel.cert, users: [], removed: [] });
    this.relay.configure(meetingAddress(parcel.relay));
    deps.log.info('carrying a leave to devices that were off', { devices: this.to.size });
  }

  private sign(data: Uint8Array): Buffer { return signEd25519(this.key.priv, data); }

  stop(): void { this.relay.stop(); }
  nudge(): void { this.relay.nudge(); }
  /** Whoever is online and still has not answered is tried again, once its pause is over. */
  again(): void { for (const fp of this.to.keys()) if (this.relay.online(fp)) void this.tell(fp); }

  /** Whether the device behind `fp` is to be told now: the parcel may have been taken back meanwhile. */
  private due(fp: string, kind: ParcelTarget['kind']): { parcel: Parcel; target: ParcelTarget } | undefined {
    const parcel = parcelNow(this.dir, this.leave);
    if (!parcel) { this.done([]); return undefined; }
    if (!deliverable(this.dir, parcel, this.deps.companies)) return;
    const target = parcel.to.find((entry) => entry.kind === kind && fingerprintOf(fromB64url(entry.key)) === fp);
    return target ? { parcel, target } : undefined;
  }

  /** A PC of the parcel is online: it gets the leave (a phone comes by itself: serve). */
  private async tell(fp: string): Promise<void> {
    const pause = this.tries.get(fp);
    if (this.busy.has(fp) || (pause && this.deps.now() < pause.at)) return;
    const due = this.due(fp, 'pc');
    if (!due) return;
    this.busy.add(fp);
    try {
      const socket = await this.relay.open(fp);
      let kept = false;
      try {
        socket.send(JSON.stringify({ t: 'courier' }));
        const signer = { deviceId: `dev_courier${fp.slice(0, 20)}`, publicKey: this.key.pub, sign: (data: Uint8Array) => this.sign(data) };
        const channel = await connectSecure(socket, signer, fp);
        socket.trusted();
        const current = this.due(fp, 'pc');
        if (!current) return;
        const { parcel } = current;
        kept = await this.answer((done) => {
          channel.onMessage((value) => done((value as { t?: unknown } | null)?.t === LEFT_HEARD));
          channel.onClose(() => done(false));
          void channel.send(JSON.parse(carryFrame(parcel.leave, parcel.rows, parcel.told))).catch(() => done(false));
        });
      } finally { socket.close(); }
      if (kept) { this.heard(due.target); return; }
    } catch (error) { this.deps.log.debug('a PC did not hear a leave', { error: errorText(error) }); } finally { this.busy.delete(fp); }
    const n = (pause?.n ?? 0) + 1;
    this.tries.set(fp, { n, at: this.deps.now() + Math.min(RETRY_MAX_MS, LOOK_MS * 2 ** Math.min(n - 1, 10)) });
  }

  /** A phone of the parcel dialled this caller: the usual handshake with exactly its key, then the leave. */
  private async serve(tunnel: DirectPeer): Promise<void> {
    const due = this.due(tunnel.peer, 'phone');
    if (!due) { tunnel.close(); return; }
    const { target } = due;
    const signer = { deviceId: `dev_courier${tunnel.peer.replace(/[^0-9a-z]/g, '').slice(0, 20)}`, publicKey: this.key.pub, sign: (data: Uint8Array) => this.sign(data) };
    const channel = await acceptSecure(tunnel as SocketLike, signer, (pub, id) => (b64url(pub) === target.key ? id : undefined));
    tunnel.trusted();
    if (!this.due(tunnel.peer, 'phone')) { channel.close(); return; }
    const heard = await this.answer((done) => {
      channel.onMessage((value) => { if ((value as { t?: unknown } | null)?.t === LEFT_HEARD) done(true); });
      channel.onClose(() => done(false));
      void channel.send({ t: 'left', left: this.leave }).catch(() => done(false));
    });
    channel.close();
    if (heard) this.heard(target);
  }

  private answer(ask: (done: (heard: boolean) => void) => void): Promise<boolean> {
    return new Promise((resolve) => {
      const timers = this.deps.timers ?? realTimers;
      const timer = timers.set(() => resolve(false), ANSWER_MS);
      ask((heard) => { timers.clear(timer); resolve(heard); });
    });
  }

  private heard(target: ParcelTarget): void {
    this.deps.log.info('a device that was off heard the leave', { kind: target.kind });
    this.done(heardBy(this.dir, this.leave, target.key));
  }

  /** Those still to be told; none: this trip is over. */
  private done(left: ParcelTarget[]): void {
    this.to = byFingerprint(left);
    if (left.length) return;
    this.relay.stop();
    this.over();
  }
}

const byFingerprint = (targets: readonly ParcelTarget[]): Map<string, ParcelTarget> => new Map(targets.map((target) => [fingerprintOf(fromB64url(target.key)), target]));
