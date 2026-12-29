// The devices of this PC's company on the public relays (29.12.2026): each one of the list gets its PairWay, so that two of them
// find each other and link without any server of ours. A device this PC never heard of comes in at the door (first-meeting.ts).
//   mesh.setRelays(ways)              // devices/mesh.ts asks here while it dials (reach.ts waysTo) and when a PC is needed
//   ways.say(deviceId, word, doc)     // a longer word to one device; ways.words = ... reads those that come
// A removed PC keeps a way on which it is only told of its removal (gone-way.ts); the PCs of the list hear of it on theirs.
// Owns: which device has a way, and what its messages do to the mesh and the phones' bridge. Never: a link for a removed or held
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
import { GoneWay, rootsOf } from './gone-way.ts';
import { PairWay, type PairDeps } from './pair-way.ts';
import { PcRtc } from './pc-rtc.ts';
import { relayPhone, type PhoneBridge } from './phone.ts';
import { keyOf } from './relay-wire.ts';
import type { Texts } from './texts.ts';
import type { Due } from './until-got.ts';

/** Which devices this PC heard on the relays, by fingerprint: also after a restart. */
const HEARD = 'relays.heard';
/** Tries of listed devices that may run at once. */
const TRIES = 40;
const WAKE_AGAIN = 60_000;
/** The confirmation of a word leaves in this time. */
const ANSWERED_AFTER = 3000;
/** A word may end the very device it came from, or this one: its way stays this long, so that the confirmation can be asked again. */
const HOLD_FOR = 15_000;

/** What the devices hear of removals (company/gone-words.ts), by device key. */
export interface Tells {
  /** The removed PCs that are answered. */
  out(): readonly string[];
  about(key: string): Due | undefined;
  due(key: string): readonly Due[];
  onChange(run: () => void): () => void;
}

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
  through?: PairDeps['through'];
  /** The rows that let this PC in. */
  rows(): readonly unknown[];
  /** A device with this key is known: in the list, also as removed or held, or this PC. */
  knows(key: string): boolean;
  /** Takes the device with this key by the rows it shows (company/trust.ts admitRows). */
  admit(rows: readonly unknown[], key: string): Promise<boolean>;
  gone?: Tells;
  /** The texts that wait for a device (texts.ts), by its key. */
  texts?: Pick<Texts, 'due' | 'onChange'>;
  /** The last way that was held for a confirmation is free (holding). */
  over?(): void;
}

export class CompanyWays implements MeshRelays {
  /** Reads the words of listed devices. If it throws, the word is not confirmed and comes again. `answered`: the confirmation had time to leave. */
  words: ((deviceId: string, word: Word, answered: Promise<void>) => void | Promise<void>) | undefined;
  private readonly deps: CompanyWaysDeps;
  private readonly repo: DevicesRepo;
  private readonly kv: KvRepo;
  private readonly rtc: Pick<PcRtc, 'dial' | 'answer' | 'stop'>;
  private readonly door: FirstMeeting;
  private readonly pairs = new Map<string, PairWay>();
  /** The ways to removed PCs, by key. */
  private readonly gone = new Map<string, GoneWay>();
  /** Words that are read or were just confirmed, by device: its way stays. */
  private readonly held = new Map<string, number>();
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
    this.offs = [bus.on('device.upserted', look), bus.on('numbers.changed', look), bus.on('link.up', look), finding.onChange(() => this.anew()), ...(this.deps.gone ? [this.deps.gone.onChange(look)] : []), ...(this.deps.texts ? [this.deps.texts.onChange(look)] : [])];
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

  /** A word came whose confirmation may still have to leave: finding stays on, also when that word removed this PC. */
  holding(): boolean { return this.held.size > 0; }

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
    for (const way of [...this.pairs.values(), ...this.gone.values()]) way.close();
    this.pairs.clear();
    this.gone.clear();
  }
  /** Something in the list or a link changed; many changes at once are one look. */
  private look(): void {
    if (this.looking) return;
    this.looking = true;
    queueMicrotask(() => { this.looking = false; if (this.offs.length) this.compare(); });
  }
  private compare(): void {
    const wanted = new Map(this.repo.list().filter((one) => one.publicKey && (relayPhone(one) || this.deps.mesh.linkable(one))).map((one) => [one.id, one]));
    const listed = new Set([...wanted.values()].map((one) => one.publicKey)), out = new Set(this.deps.gone?.out().filter((key) => !listed.has(key)));
    // One root has one way at a time: what ends is closed before the other kind opens.
    for (const [key, way] of this.gone) if (!out.has(key)) { way.close(); this.gone.delete(key); }
    for (const [id, pair] of this.pairs) {
      if (wanted.get(id)?.publicKey === pair.peer.key || this.held.has(id)) continue;
      pair.close();
      this.pairs.delete(id);
    }
    for (const [id, record] of wanted) {
      if (!this.pairs.has(id) && !this.door.holds(record.publicKey!)) this.pairs.set(id, this.open(record));
      const pair = this.pairs.get(id);
      if (this.deps.mesh.online(id)) pair?.up(); else pair?.seek();
      pair?.fresh();
    }
    const open = new Set([...this.pairs.values()].map((pair) => pair.peer.key));
    for (const key of out) if (!this.gone.has(key) && !open.has(key) && !this.door.holds(key)) this.gone.set(key, this.tell(key));
    for (const way of this.gone.values()) way.fresh();
  }
  private tell(key: string): GoneWay {
    const { finding, identity, log, gone } = this.deps;
    const way = new GoneWay(finding, () => rootsOf(identity, key), { answer: () => gone?.about(key), due: () => gone?.due(key) ?? [] });
    way.ready.catch((error: unknown) => log.warn('no way over the public relays to a removed PC', { error: String(error) }));
    return way;
  }
  /** Reads one word of this device; its way stays until the confirmation went out. */
  private async take(id: string, pair: PairWay, word: Word): Promise<void> {
    if (!this.words) throw new Error('nobody reads this word here');
    this.held.set(id, (this.held.get(id) ?? 0) + 1);
    try { await this.words(id, word, new Promise((resolve) => { pair.after(resolve, ANSWERED_AFTER); })); }
    finally { pair.after(() => this.free(id), HOLD_FOR); }
  }
  private free(id: string): void {
    const left = this.held.get(id)! - 1;
    if (left) { this.held.set(id, left); return; }
    this.held.delete(id);
    this.look();
    if (!this.held.size) queueMicrotask(() => this.deps.over?.());
  }

  private open({ id, kind, fingerprint: fp, publicKey }: DeviceRecord): PairWay {
    const { deps } = this, { mesh, phones, log } = deps, phone = kind === 'phone';
    const pair: PairWay = new PairWay({ key: publicKey!, fp, role: phone ? 'answers' : 'smaller' }, {
      finding: deps.finding, identity: deps.identity, rtc: this.rtc,
      addresses: () => deps.addresses().map((address) => new URL(address).host),
      linked: () => mesh.online(id),
      answers: (timeoutMs) => mesh.answers(id, timeoutMs),
      link: (open) => mesh.linkOver(id, open),
      incoming: async (socket) => {
        if (phone) await phones.acceptDirect(socket, (key) => keyOf(key, fp));
        else if (await mesh.accept(socket, fp, socket.way) === undefined) throw new Error('the other link stays');
      },
      ...(phone ? {} : { found: (addresses: readonly string[]) => this.found(id, fp, addresses) }),
      word: (word) => (word.w === 'row' ? undefined : this.take(id, pair, word)), // a row: it is in the list already
      due: () => [...(phone ? [] : deps.gone?.due(publicKey!) ?? []), ...(deps.texts?.due(publicKey!) ?? [])], // the phone apps do not read `gone` yet
      rows: () => deps.rows() as readonly Plain[],
      through: deps.through,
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

