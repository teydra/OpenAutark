// The devices of this PC's company on the public relays (29.12.2026): each one of the list gets its PairWay, so that two of them
// find each other and link without any server of ours. A device this PC never heard of comes in at the door (first-meeting.ts).
//   mesh.setRelays(ways)              // devices/mesh.ts asks here while it dials (reach.ts waysTo) and when a PC is needed
//   ways.say(deviceId, word, doc)     // a longer word to one device; ways.words = ... reads those that come
// Owns: which device has a way, and what its messages do to the mesh and the phones' bridge. Never: a way for a removed or held
// device, the messages themselves (pair-way.ts), the handshake, which of two links stays (mesh-direct.ts), our server.

import type { Plain, Word } from '../../../shared/link/find/messages.ts';
import type { Bus } from '../../bus.ts';
import type { Clock, Logger } from '../../contracts.ts';
import type { Db } from '../../db/database.ts';
import { KvRepo } from '../../store/kv.ts';
import type { SocketLike } from '../channel.ts';
import type { Finding } from '../finding.ts';
import type { DeviceMesh } from '../mesh.ts';
import { firstOpen, type MeshRelays } from '../reach.ts';
import { DevicesRepo, type DeviceRecord } from '../repo.ts';
import { FirstMeeting } from './first-meeting.ts';
import { PairWay, type PairDeps } from './pair-way.ts';
import { PcRtc } from './pc-rtc.ts';
import { relayPhone, type PhoneBridge } from './phone.ts';
import { keyOf } from './relay-wire.ts';

/** Which devices this PC heard on the relays, by fingerprint: also after a restart. */
const HEARD = 'relays.heard';
/** Tries of listed devices that may run at once. */
const TRIES = 40;
const WAKE_AGAIN = 60_000;

export interface CompanyWaysDeps {
  finding: Finding;
  identity: PairDeps['identity'];
  db: Db;
  bus: Pick<Bus, 'on'>;
  log: Logger;
  clock: Clock;
  mesh: Pick<DeviceMesh, 'online' | 'answers' | 'linkOver' | 'accept' | 'linkable' | 'startResting' | 'setRelays'>;
  phones: Pick<PhoneBridge, 'acceptDirect'>;
  stun(): readonly string[] | undefined;
  /** This PC's own addresses, `http://ip:port`. */
  addresses(): readonly string[];
  dial(address: string, to: string): Promise<SocketLike>;
  /** The rows that let this PC in. */
  rows(): readonly unknown[];
  /** A device with this key is known: in the list, also as removed or held, or this PC. */
  knows(key: string): boolean;
  /** Takes the device with this key by the rows it shows (company/trust.ts admitRows). */
  admit(rows: readonly unknown[], key: string): Promise<boolean>;
}

export class CompanyWays implements MeshRelays {
  /** Reads the words of listed devices. If it throws, the word is not confirmed and comes again. */
  words: ((deviceId: string, word: Word) => void | Promise<void>) | undefined;
  private readonly deps: CompanyWaysDeps;
  private readonly repo: DevicesRepo;
  private readonly kv: KvRepo;
  private readonly rtc: Pick<PcRtc, 'dial' | 'answer' | 'stop'>;
  private readonly door: FirstMeeting;
  private readonly pairs = new Map<string, PairWay>();
  private readonly woken = new Map<string, number>();
  private offs: Array<() => void> = [];
  private looking = false;

  constructor(deps: CompanyWaysDeps, rtc?: Pick<PcRtc, 'dial' | 'answer' | 'stop'>) {
    this.deps = deps;
    this.repo = new DevicesRepo(deps.db);
    this.kv = new KvRepo(deps.db);
    this.rtc = rtc ?? new PcRtc({ log: deps.log, stun: () => deps.stun(), listed: TRIES });
    this.door = new FirstMeeting({ finding: deps.finding, identity: deps.identity, log: deps.log, knows: (key) => deps.knows(key), admit: (rows, key) => deps.admit(rows, key), free: () => this.look() });
  }

  start(): void {
    const { bus, finding, mesh } = this.deps, look = (): void => this.look();
    this.offs = [bus.on('device.upserted', look), bus.on('numbers.changed', look), bus.on('link.up', look), finding.onChange(() => this.anew())];
    mesh.setRelays(this);
    this.anew();
  }
  stop(): void {
    for (const off of this.offs.splice(0)) off();
    this.deps.mesh.setRelays(undefined);
    this.door.close();
    this.closeAll();
    this.rtc.stop();
  }
  /** False: that device has no way here, or nobody confirmed the word. `doc`: the same if it is said again later. */
  async say(deviceId: string, word: Word, doc?: string): Promise<boolean> { return await this.pairs.get(deviceId)?.say(word, doc) ?? false; }

  // ---------------------------------------------------------------- what the mesh asks (reach.ts MeshRelays)

  known(device: DeviceRecord): boolean { return this.kv.has(HEARD, device.fingerprint); }
  blocked(device: DeviceRecord): boolean { return this.pairs.get(device.id)?.blocked() ?? false; }
  async reach(device: DeviceRecord): Promise<string> { return await this.pairs.get(device.id)?.reach() ?? 'relays'; }
  /** The hook for a PC that rests: a person or an agent needs it, and it answers no knock. The half-hourly knock never comes here. */
  needed(device: DeviceRecord): void {
    const pair = this.pairs.get(device.id), now = this.deps.clock.now();
    if (!pair) return;
    pair.seek(true);
    void pair.reach().then(async (reach) => {
      if (reach !== 'silent' || now - (this.woken.get(device.id) ?? -Infinity) < WAKE_AGAIN) return;
      this.woken.set(device.id, now);
      await this.deps.mesh.startResting(device.id);
    }).catch((error: unknown) => this.deps.log.debug('a PC that is needed was not woken', { deviceId: device.id, error: String(error) }));
  }

  // ---------------------------------------------------------------- the list

  /** Finding went on or off: every way from before is closed. */
  private anew(): void {
    this.closeAll();
    void this.door.open();
    this.look();
  }
  private closeAll(): void {
    for (const pair of this.pairs.values()) pair.close();
    this.pairs.clear();
  }
  /** Something in the list or a link changed; many changes at once are one look. */
  private look(): void {
    if (this.looking) return;
    this.looking = true;
    queueMicrotask(() => { this.looking = false; if (this.offs.length) this.compare(); });
  }
  private compare(): void {
    const wanted = new Map(this.repo.list().filter((one) => one.publicKey && (relayPhone(one) || this.deps.mesh.linkable(one))).map((one) => [one.id, one]));
    for (const [id, pair] of this.pairs) {
      if (wanted.get(id)?.publicKey === pair.peer.key) continue;
      pair.close();
      this.pairs.delete(id);
    }
    for (const [id, record] of wanted) {
      if (!this.pairs.has(id) && !this.door.holds(record.publicKey!)) this.pairs.set(id, this.open(record));
      const pair = this.pairs.get(id);
      if (this.deps.mesh.online(id)) pair?.up(); else pair?.seek();
    }
  }

  private open({ id, kind, fingerprint: fp, publicKey }: DeviceRecord): PairWay {
    const { deps } = this, { mesh, phones, log } = deps, phone = kind === 'phone';
    const pair = new PairWay({ key: publicKey!, fp, role: phone ? 'answers' : 'smaller' }, {
      finding: deps.finding, identity: deps.identity, rtc: this.rtc,
      addresses: () => deps.addresses().map((address) => new URL(address).host),
      linked: () => mesh.online(id),
      answers: (timeoutMs) => mesh.answers(id, timeoutMs),
      link: (open) => mesh.linkOver(id, open),
      incoming: async (socket) => {
        if (phone) await phones.acceptDirect(socket, (key) => keyOf(key, fp));
        else if (await mesh.accept(socket, fp, 'rtc') === undefined) throw new Error('the other link stays');
      },
      ...(phone ? {} : { found: (addresses: readonly string[]) => this.found(id, fp, addresses) }),
      word: (word) => {
        if (word.w === 'row') return; // it is in the list already
        if (!this.words) throw new Error('nobody reads this word here');
        return this.words(id, word);
      },
      rows: () => deps.rows() as readonly Plain[],
      known: () => this.kv.has(HEARD, fp),
      heard: () => { this.kv.set(HEARD, fp, true, deps.clock.now()); log.info('heard on the public relays for the first time', { deviceId: id }); },
    });
    pair.ready.catch((error: unknown) => log.warn('no way over the public relays to this device', { deviceId: id, error: String(error) }));
    return pair;
  }
  /** Where that PC says it can be dialed. Nothing of it is kept: its row gets its addresses over the link. */
  private found(id: string, fp: string, addresses: readonly string[]): void {
    const own = new Set(this.deps.addresses().map((address) => new URL(address).host));
    const others = addresses.filter((address) => !own.has(address));
    if (others.length) void this.deps.mesh.linkOver(id, () => firstOpen(others.map((address) => () => this.deps.dial(`http://${address}`, fp))), 'direct').catch(() => undefined);
  }
}

