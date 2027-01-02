// This PC as the relay of its company: people and devices whose networks do not let them reach each other directly meet at
// this PC, which passes what they send each other on, encrypted (turn.ts, in a process of its own).
//
// It has two kinds of rooms: a meeting, and a link of two devices (devices/pass.ts), each with its own caps. A room nobody
// renews any more, because the PC that holds it went away, ends by itself (LEASE_MS, LINK_LEASE_MS).
//
// The port is kept open (keepOpen) while somebody may need it: another device of the company is linked, or a meeting waits for
// guests (wanted). Until then the home router is asked nothing: a fresh Autark asked it during the setup, and a Mac laid
// "Allow Autark to find devices on local networks?" over the first card (1.1.2027). Kept open, the router lets it through (UDP
// and TCP, IPv4 and IPv6), and the person's switch or the last device's leave closes it and takes the router's mapping back.
// Without a login a stranger gets nothing there (turn.ts). Without a router that lets it through, this PC has nothing to give: it closes again and says so for a while
// instead of trying at every ask. It opens nothing where Windows would ask the person about it (firewall.ts).
//
// It decides nothing about people: who is in a meeting and gets a login, and which PC relays, says the PC that holds the
// call (relay-desk.ts); whether that PC may ask at all is checked there too, before it gets here.
// Owns: the relay's life on this PC, its limits per asker, its addresses. Never: a login of its own making, a log line with
// an address or a login in it.

import os from 'node:os';
import type { Logger } from '../../contracts.ts';
import { defaultGateways, localAddressFor } from '../../http/gateway.ts';
import { ip6Bytes } from '../../http/pinhole.ts';
import { PortKeeper, unreachableIp, type PortMap } from '../../http/portmap.ts';
import { globalIpv6, lanAddresses } from '../../pwa/urls.ts';
import type { RelayEvents, RelayPort } from './relay-process.ts';
import type { Word } from './turn.ts';

/** Above the app's other ports: 47811, the peer listener's 47812, the searches in the home network, 47813 and 47814 (person/near.ts); the next free one when it is taken. */
export const RELAY_PORT = 47_815;
/** Seconds the router is asked for at a time (renewed at half): a PC that loses its power leaves no open port for long. */
export const RELAY_LEASE_S = 600;
/** A meeting nobody renews ends after this. */
const LEASE_MS = 5 * 60_000;
/** A link of two devices nobody renews, after this. */
export const LINK_LEASE_MS = 10 * 60_000;
const SWEEP_MS = 15_000;
/** How long the first ask waits for the router; later ones get what came meanwhile. */
const ROUTER_MS = 4_000;
const UNREACHABLE_MS = 10 * 60_000;
/** Where no router lets the port through, that is tried again after this, or in another network; an ask tries it sooner. A
 *  refusal, such as a firewall rule still missing, is looked at again after UNREACHABLE_MS: an answer on the screen changes it. */
const KEEP_AGAIN_MS = 60 * 60_000;
/** A PC somebody reached from outside counts as proven for this long, while it is in the same network. */
const PROVEN_MS = 30 * 24 * 60 * 60_000;
const MAX_MEETINGS = 8;
/** Of one asking PC. */
const MAX_MEETINGS_PER_ASKER = 4;
const MAX_LINKS = 64;
/** Of one asking device. */
const MAX_LINKS_PER_ASKER = 8;
/** Everybody in the largest meeting with all their devices, and its guests. */
export const MAX_WORDS = 48;
const NAME = /^[A-Za-z0-9_-]{8,64}$/;
const MEETING = /^[\w:.-]{1,128}$/;
/** A link's room is 16 random bytes, and exactly two meet in it. */
const LINK = /^[0-9a-f]{32}$/;

/** Why this PC does not relay now. */
export type RelayNo = 'off' | 'firewall' | 'unreachable' | 'full' | 'failed' | 'bad';
/** Where a meeting's people find the relay: `outside` from everywhere, `inside` from this PC and its own network. */
export interface RelayPlace { outside: string[]; inside: string[]; proven: boolean }
/** When somebody from outside last came in, and the address this PC had in its network then. */
export interface Proof { at: number; local: string }
/** Whether it would, asked before anything opens. */
export interface RelayOffer { proven: boolean; mapped: boolean }

type Mapper = Pick<PortMap, 'map'>;
export interface HostDeps {
  log: () => Logger;
  /** The person lets meetings run through this PC, and it listens on its network at all. */
  enabled: () => boolean;
  /** Somebody may need the port soon, so it is kept open without a room too. A room opens it in any case. */
  wanted: () => boolean;
  /** Listening asks nobody on this PC (firewall.ts). */
  firewall: () => Promise<boolean>;
  start: (events: RelayEvents) => RelayPort;
  /** The router's mapping (IPv4) and its opening for IPv6, for one protocol each. */
  portmap: (protocol: 'UDP' | 'TCP') => Mapper;
  pinhole: (protocol: 'UDP' | 'TCP') => Mapper;
  /** The router already lets the peer listener through. */
  mapped: () => boolean;
  /** Kept over restarts. */
  proof: { get(): Proof | undefined; set(proof: Proof): void };
  /** This PC's own, unless a test passes others. */
  interfaces?: () => NodeJS.Dict<os.NetworkInterfaceInfo[]>;
  gateways?: () => Promise<string[]>;
  /** A test network without a router: the address everybody reaches this PC at. */
  testAddress?: string;
  now?: () => number;
}

interface Held { by: string; words: readonly Word[]; until: number }
interface Open {
  relay: RelayPort;
  port: number;
  /** This PC's address in its own network, or its public one. */
  local?: string;
  addresses: string[];
  keepers: Record<'udp4' | 'tcp4' | 'udp6' | 'tcp6', PortKeeper>;
}

const urls = (host: string, protocols: readonly string[]): string[] => protocols.map((protocol) => `turn:${host}?transport=${protocol}`);
const hostOf = (url: string | undefined): string | undefined => (url ? new URL(url).host : undefined);

/** The home network's part of an IPv6 address (its first 64 bits). */
const netOf = (address: string): string => ip6Bytes(address).subarray(0, 8).toString('hex');

export class RelayHost {
  private readonly deps: HostDeps;
  private readonly now: () => number;
  private readonly meetings = new Map<string, Held>();
  private readonly links = new Map<string, Held>();
  /** The port stays open without a room too. */
  private keeping = false;
  private keepAgain = 0;
  private open?: Open;
  /** One step of opening, closing or holding after the other. */
  private last: Promise<unknown> = Promise.resolve();
  private timer?: ReturnType<typeof setInterval>;
  private unreachableUntil = 0;

  constructor(deps: HostDeps) { this.deps = deps; this.now = deps.now ?? Date.now; }

  /** Whether this PC would relay; opens nothing. */
  async offer(): Promise<RelayOffer | { no: RelayNo }> {
    const no = await this.refusal();
    return no ? { no } : { proven: this.proven(await this.addresses()), mapped: Boolean(this.open) || this.deps.mapped() };
  }

  /** From now on the port is open while it is `wanted` and the person lets it. */
  keepOpen(): Promise<void> { this.keeping = true; this.watch(); return this.inTurn(() => this.keep()); }

  /** `wanted` changed: the port opens or closes now, not at the next beat. */
  look(): Promise<void> { return this.inTurn(() => this.sweep()); }

  /** These are the logins of `by`'s meeting from now on (all of them), or the two of a `link`; opens the relay when it is not open. Renews it too. */
  hold(by: string, room: string, words: readonly Word[], link = false): Promise<RelayPlace | { no: RelayNo }> { return this.inTurn(() => this.take(by, room, words, link)); }

  /** That room is needed no longer. */
  end(by: string, room: string): Promise<void> { return this.inTurn(() => this.drop([`${by}|${room}`])); }

  /** Another address, another router: the ports are asked for again, on the address this PC has now. */
  networkChanged(): Promise<void> {
    this.unreachableUntil = 0;
    this.keepAgain = 0;
    return this.inTurn(async () => {
      const open = this.open;
      if (!open) return this.keep();
      const { local, all } = await this.addresses();
      if (local === open.local && all.every((address) => open.addresses.includes(address))) return;
      const now = await open.relay.open(all, open.port).catch(() => undefined);
      if (!now || this.open !== open) return;
      open.local = local;
      open.addresses = now.addresses;
      for (const keeper of Object.values(open.keepers)) await keeper.stop();
      await this.reach(open);
      if (this.idle && !this.outside(open).length) await this.close();
    });
  }

  /** Meetings it carries now. */
  get running(): number { return this.meetings.size; }

  /** Links of two devices it carries now. */
  get linked(): number { return this.links.size; }

  async stop(): Promise<void> { this.keeping = false; this.meetings.clear(); this.links.clear(); await this.inTurn(() => this.close()); }

  private get idle(): boolean { return !this.meetings.size && !this.links.size; }
  private get kept(): boolean { return this.keeping && this.deps.enabled() && this.deps.wanted(); }

  private watch(): void {
    this.timer ??= setInterval(() => { void this.inTurn(() => this.sweep()); }, SWEEP_MS);
    this.timer.unref?.();
  }

  private async keep(): Promise<void> {
    if (!this.kept || this.open || this.now() < this.keepAgain) return;
    this.keepAgain = this.now() + KEEP_AGAIN_MS;
    if (await this.refusal()) { this.keepAgain = this.now() + UNREACHABLE_MS; return; }
    const open = await this.begin().catch(() => undefined);
    if (open && !this.outside(open).length) await this.close();
  }

  private inTurn<T>(step: () => Promise<T>): Promise<T> {
    const next = this.last.then(step);
    this.last = next.catch(() => undefined);
    return next;
  }

  private proven({ local }: { local?: string }): boolean {
    const proof = this.deps.proof.get();
    return !!proof && proof.local === (local ?? '') && this.now() - proof.at < PROVEN_MS;
  }

  private async refusal(): Promise<RelayNo | undefined> {
    if (!this.deps.enabled()) return 'off';
    if (this.now() < this.unreachableUntil) return 'unreachable';
    return await this.deps.firewall() ? undefined : 'firewall';
  }

  private async take(by: string, room: string, words: readonly Word[], link: boolean): Promise<RelayPlace | { no: RelayNo }> {
    const id = `${by}|${room}`;
    const [rooms, others, max, each, lease] = link ? [this.links, this.meetings, MAX_LINKS, MAX_LINKS_PER_ASKER, LINK_LEASE_MS] : [this.meetings, this.links, MAX_MEETINGS, MAX_MEETINGS_PER_ASKER, LEASE_MS];
    const fits = link ? LINK.test(room) && words.length === 2 : MEETING.test(room) && words.length > 0 && words.length <= MAX_WORDS;
    if (!fits || others.has(id) || !words.every(({ name, word }) => NAME.test(name) && NAME.test(word))) return { no: 'bad' };
    // A name of another room is a guess at somebody else's login
    for (const [other, held] of [...this.meetings, ...this.links]) if (other !== id && held.words.some(({ name }) => words.some((word) => word.name === name))) return { no: 'bad' };
    if (!rooms.has(id)) {
      const no = await this.refusal();
      if (no) return { no };
      if (rooms.size >= max || [...rooms.values()].filter((held) => held.by === by).length >= each) return { no: 'full' };
    } else if (!this.deps.enabled()) { await this.drop([id]); return { no: 'off' }; }
    rooms.set(id, { by, words, until: this.now() + lease });
    try {
      const open = this.open ?? await this.begin();
      await open.relay.hold(id, words);
      const outside = this.outside(open);
      if (outside.length) return { outside, inside: open.local ? urls(`${open.local}:${open.port}`, ['udp', 'tcp']) : [], proven: this.proven(open) };
    } catch (error) {
      this.deps.log().warn('meeting relay did not open', { error: String((error as Error)?.message ?? error).slice(0, 160) });
      await this.drop([id]);
      if (this.idle) await this.close();
      return { no: 'failed' };
    }
    this.unreachableUntil = this.now() + UNREACHABLE_MS;
    this.deps.log().info('meeting relay: nobody outside reaches this PC');
    await this.drop([id]);
    if (this.idle) await this.close();
    return { no: 'unreachable' };
  }

  private async addresses(): Promise<{ local?: string; all: string[] }> {
    if (this.deps.testAddress) return { local: this.deps.testAddress, all: [this.deps.testAddress] };
    const interfaces = this.deps.interfaces ?? os.networkInterfaces;
    const { lan } = lanAddresses(interfaces);
    let local = lan.find((address) => !unreachableIp(address)); // a server with an address of its own on the internet
    for (const router of local ? [] : await (this.deps.gateways ?? defaultGateways)().catch(() => [] as string[])) {
      local ??= localAddressFor(router, interfaces()) ?? undefined;
    }
    return { ...(local ? { local } : {}), all: [...(local ? [local] : []), ...globalIpv6(interfaces)] };
  }

  private async begin(): Promise<Open> {
    const { local, all } = await this.addresses();
    if (!all.length) throw new Error('no address');
    let open: Open | undefined;
    const relay = this.deps.start({
      used: (_login, address) => this.used(address),
      log: (line) => this.deps.log().info('meeting relay', { line }),
      ended: () => { if (this.open === open) void this.inTurn(() => this.again()); },
    });
    try {
      const { port, addresses } = await relay.open(all, RELAY_PORT);
      const keep = (map: Mapper) => new PortKeeper(map, () => undefined);
      open = { relay, port, addresses, ...(local ? { local } : {}), keepers: { udp4: keep(this.deps.portmap('UDP')), tcp4: keep(this.deps.portmap('TCP')), udp6: keep(this.deps.pinhole('UDP')), tcp6: keep(this.deps.pinhole('TCP')) } };
    } catch (error) { relay.stop(); throw error; }
    this.open = open;
    this.watch();
    await this.reach(open);
    this.deps.log().info('meeting relay open', { port: open.port, ways: this.outside(open).length });
    return open;
  }

  /** Asks the router for every way in, and waits a moment for its answers. */
  private async reach(open: Open): Promise<void> {
    if (this.deps.testAddress) return;
    const { udp4, tcp4, udp6, tcp6 } = open.keepers;
    const behindRouter = open.local !== undefined && unreachableIp(open.local);
    const wanted = [...(behindRouter ? [udp4, tcp4] : []), ...(open.addresses.some((address) => address.includes(':')) ? [udp6, tcp6] : [])];
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.all(wanted.map((keeper) => keeper.start(open.port).catch(() => undefined))),
      new Promise<void>((resolve) => { timer = setTimeout(resolve, ROUTER_MS); }),
    ]);
    if (timer) clearTimeout(timer);
  }

  /** The addresses everybody outside can use, the way that carries sound best first. */
  private outside(open: Open): string[] {
    const { udp4, tcp4, udp6, tcp6 } = open.keepers;
    const six = open.addresses.find((address) => address.includes(':'));
    const own = open.local && (this.deps.testAddress || !unreachableIp(open.local)) ? `${open.local}:${open.port}` : undefined;
    const way = (host: string | undefined, protocol: string) => (host ? urls(host, [protocol]) : []);
    // A PC with a public IPv4 address of its own stands behind no home router, so nothing closes its IPv6 either
    const sixth = (keeper: PortKeeper) => (six && (own || keeper.url()) ? `[${six}]:${open.port}` : undefined);
    return [...way(own ?? hostOf(udp4.url()), 'udp'), ...way(own ?? hostOf(tcp4.url()), 'tcp'), ...way(sixth(udp6), 'udp'), ...way(sixth(tcp6), 'tcp')];
  }

  /** Somebody logged in: from outside is the proof that this PC can be reached. */
  private used(address: string): void {
    const open = this.open;
    if (!open || address === open.local) return;
    const six = address.includes(':');
    const own = [hostOf(open.keepers.udp4.url()), hostOf(open.keepers.tcp4.url())].some((host) => host?.split(':')[0] === address) // through the router and back
      || (six && open.addresses.some((mine) => mine.includes(':') && netOf(mine) === netOf(address))); // the same home
    const local = open.local ?? '';
    const last = this.deps.proof.get();
    if (own || (!six && unreachableIp(address)) || (last?.local === local && this.now() - last.at < PROVEN_MS / 30)) return;
    this.deps.proof.set({ at: this.now(), local });
    this.deps.log().info('meeting relay reached from outside');
  }

  /** The process ended by itself: the rooms it carried get it back once, with the same logins. */
  private async again(): Promise<void> {
    this.deps.log().warn('meeting relay ended by itself');
    await this.close();
    if (this.idle) { this.keepAgain = this.now() + KEEP_AGAIN_MS; return; }
    try {
      const open = await this.begin();
      for (const [id, { words }] of [...this.meetings, ...this.links]) await open.relay.hold(id, words);
    } catch { this.meetings.clear(); this.links.clear(); await this.close(); }
  }

  private async sweep(): Promise<void> {
    const now = this.now();
    const enabled = this.deps.enabled();
    if (!this.kept) this.keepAgain = 0; // wanted or switched on again: at once
    await this.drop([...this.meetings, ...this.links].filter(([, held]) => held.until <= now || !enabled).map(([id]) => id));
    await this.keep();
  }

  private async drop(ids: readonly string[]): Promise<void> {
    for (const id of ids) if (this.meetings.delete(id) || this.links.delete(id)) await this.open?.relay.hold(id, []).catch(() => undefined);
    if (this.idle && !this.kept) await this.close();
  }

  private async close(): Promise<void> {
    if (this.timer && !this.keeping) { clearInterval(this.timer); this.timer = undefined; }
    const open = this.open;
    this.open = undefined;
    if (!open) return;
    open.relay.stop();
    await Promise.all(Object.values(open.keepers).map((keeper) => keeper.stop().catch(() => undefined)));
    this.deps.log().info('meeting relay closed');
  }
}
