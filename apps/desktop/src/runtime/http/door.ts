// The door of a phone (24.12.2026): Autark's runtime inside a phone's app listens for nobody, so every other phone reached it
// over the meeting server. Now a phone of the company that is on such a tunnel asks (`direct.open`, rpc/handlers/direct.ts),
// and this runtime opens one random port on each of its own Wi-Fi, cable or hotspot IPv4 addresses that lies in one of the
// asking phone's networks – never 0.0.0.0, mobile data or a VPN – for DOOR_MS at most and for that phone's key alone.
// - It serves the upgrade on /peer/phone and nothing else (PeerRoutes without a mesh). The pinned handshake decides as
//   everywhere, and it refuses every key nobody asked for, also another accepted phone's.
// - It closes at the first of: every asker is linked, their time is over, one of its addresses is gone, the runtime stops.
//   Closing ends the port and what is still in its handshake; a link that stands stays.
// - Asking again gives the same door until the same moment. One key gets DOOR_TRIES doors without a link, then none until this
//   phone's networks change: a phone that asks in a loop holds neither the port nor the processor.
// - A stranger in the same Wi-Fi finds a port that says nothing: ADDRESS_SOCKETS connections per address, DOOR_SOCKETS in all.
// - The processor stays on (`awake`, counted by the host) from the question until no handshake is left, whatever happened.
// Owns: when the port is open, for whom, and what it costs. Never: decides who is a phone of the company (the handshake and
// rendezvous/phone.ts do) or opens anything on a PC (it has no list of a phone's networks).

import type { Server } from 'node:http';
import type { Socket } from 'node:net';
import { performance } from 'node:perf_hooks';
import type { Logger } from '../contracts.ts';
import { addressOf, type PhoneNet, type PhoneNets } from '../devices/phone-nets.ts';
import type { DoorApi } from '../rpc/extras.ts';
import { listenOn } from './listen.ts';
import { PeerRoutes, type PhoneAccept } from './peer.ts';
import { errorText } from './request.ts';
import { RateLimiter } from './security.ts';
import type { PairingHttp } from './types.ts';

/** How long the port stays open for one question. */
export const DOOR_MS = 20_000;
/** Phones one door is open for at a time. */
export const DOOR_ASKERS = 4;
/** Doors one key gets without a link, until this phone's networks change. */
export const DOOR_TRIES = 3;
/** Connections one door takes, and of one address: also those that never say a word. */
export const DOOR_SOCKETS = 8;
export const ADDRESS_SOCKETS = 4;
/** Questions of one key a minute that make this phone look at its networks. */
export const DOOR_ASKS = 10;
/** A wider "network" than this is none somebody is in: it would name every address there is. */
const WIDEST = 8;

const OPENS: ReadonlySet<PhoneNet['kind']> = new Set(['wifi', 'ethernet', 'hotspot']);

type Opened = Awaited<ReturnType<DoorApi['open']>>;
const nothing = (): Opened => ({ addresses: [] });

/** One opening: the servers by address, the keys it is open for, the connections it took. */
interface Opening {
  at: Map<string, { server: Server; port: number }>;
  asks: Map<string, { ends: number; timer: NodeJS.Timeout }>;
  sockets: Set<Socket>;
  /** Gives `awake` back. */
  release: () => void;
}

export interface DoorDeps {
  phones: PhoneAccept;
  pairing: PairingHttp;
  /** This phone's networks; undefined on a PC, where no door opens. */
  nets: () => PhoneNets | undefined;
  /** Keeps the processor on until the returned function is called (host.keepAwake). */
  keepAwake: (reason: string) => () => void;
  log: () => Logger;
  /** Tests: a shorter time than DOOR_MS. */
  openMs?: number;
}

/** The IPv4 addresses of this phone a door may open on. */
const openable = (nets: readonly PhoneNet[] | undefined): Set<string> => new Set((nets ?? []).filter((net) => OPENS.has(net.kind))
  .flatMap((net) => net.addresses.map(addressOf)).filter((one) => one?.family === 4).map((one) => one!.address));

const bitsOf = (address: string): number => address.split('.').reduce((bits, part) => bits * 256 + Number(part), 0);

/** True when `address` lies in the network `net` ("192.168.1.0/24"). */
function lies(address: string, net: string): boolean {
  const { address: base, prefix, family } = addressOf(net) ?? {};
  if (!base || family !== 4 || prefix! < WIDEST) return false;
  const size = 2 ** (32 - prefix!);
  return Math.floor(bitsOf(address) / size) === Math.floor(bitsOf(base) / size);
}

export class Door implements DoorApi {
  private readonly deps: DoorDeps;
  private readonly openMs: number;
  /** For every door of this runtime: it carries the links that came through one, and outlives them. */
  private readonly routes: PeerRoutes;
  private readonly limiter = new RateLimiter(DOOR_ASKS, 60_000);
  private readonly asking = new Map<string, Promise<Opened>>();
  private readonly tries = new Map<string, number>();
  private opening: Opening | undefined;
  private watched: PhoneNets | undefined;
  private unwatch: (() => void) | undefined;
  /** The networks a door may open in, as they were at the last look. */
  private print: string | undefined;
  private stopped = false;

  constructor(deps: DoorDeps) {
    this.deps = deps;
    this.openMs = deps.openMs ?? DOOR_MS;
    this.routes = new PeerRoutes({
      pairing: deps.pairing, phones: deps.phones, log: deps.log, interfaces: () => ({}),
      door: { admits: (key) => this.opening?.asks.has(key) === true, linked: (key) => this.linked(key) },
    });
  }

  /** Opens for the phone with this key (base64url), or says again what stands open for it. One question of a key at a time. */
  open(key: string, nets: readonly string[]): Promise<Opened> {
    const running = this.asking.get(key);
    if (running) return running;
    const asked = this.answer(key, nets).finally(() => { this.asking.delete(key); });
    this.asking.set(key, asked);
    return asked;
  }

  /** The runtime stops: the port, the handshakes and the links that came through a door end. */
  async stop(): Promise<void> {
    this.stopped = true;
    this.unwatch?.();
    if (this.opening) this.close(this.opening, 'the runtime stops');
    await this.routes.closeSockets();
  }

  private async answer(key: string, wanted: readonly string[]): Promise<Opened> {
    const nets = this.deps.nets();
    if (!nets || this.stopped) return nothing();
    this.watch(nets);
    const standing = this.standing(key, wanted);
    if (standing) return standing;
    if (!this.limiter.take(key) || (!this.opening?.asks.has(key) && (this.tries.get(key) ?? 0) >= DOOR_TRIES)) return nothing();
    const release = this.deps.keepAwake('a phone connects directly');
    try {
      await nets.fresh();
      this.changed(nets); // the answer may be older than a listener's call, never newer
      const mine = [...openable(nets.list())].filter((address) => wanted.some((net) => lies(address, net)));
      return mine.length && !this.stopped ? await this.openOn(mine, key) : nothing();
    } finally { release(); }
  }

  private async openOn(mine: readonly string[], key: string): Promise<Opened> {
    const tries = this.tries.get(key) ?? 0, asks = this.opening?.asks;
    // before anything opens: an opening nobody asked for would never close
    if (!asks?.has(key) && (tries >= DOOR_TRIES || (asks?.size ?? 0) >= DOOR_ASKERS)) return nothing();
    const opening = this.opening ??= { at: new Map(), asks: new Map(), sockets: new Set(), release: this.deps.keepAwake('a phone connects directly') };
    const added = !opening.asks.has(key);
    if (added) {
      this.tries.set(key, tries + 1);
      const timer = setTimeout(() => this.leave(opening, key, 'its time is over'), this.openMs);
      opening.asks.set(key, { ends: performance.now() + this.openMs, timer });
    }
    await Promise.all(mine.map((address) => this.listen(opening, address)));
    const standing = this.opening === opening ? this.standing(key, mine.map((address) => `${address}/32`)) : undefined;
    if (!standing && added) this.leave(opening, key, 'no address to listen on'); // asked again for another network: the door it was given stays
    return standing ?? nothing();
  }

  /** What stands open for this key in these networks, and for how much longer. */
  private standing(key: string, wanted: readonly string[]): Opened | undefined {
    const ask = this.opening?.asks.get(key);
    if (!ask) return undefined;
    const addresses = [...this.opening!.at].filter(([address]) => wanted.some((net) => lies(address, net))).map(([address, { port }]) => `http://${address}:${port}`);
    return addresses.length ? { addresses, forMs: Math.max(0, Math.round(ask.ends - performance.now())) } : undefined;
  }

  private async listen(opening: Opening, address: string): Promise<void> {
    if (opening.at.has(address)) return;
    const server = this.routes.createServer('lan');
    server.on('connection', (socket) => this.count(opening, socket));
    try {
      const port = await listenOn(server, address, 0);
      if (this.opening !== opening || opening.at.has(address)) { shut(server); return; }
      opening.at.set(address, { server, port });
    } catch (error) { this.deps.log().info('direct door: one address did not open', { error: errorText(error) }); }
  }

  /** A connection of the door has a seat, or is cut before it said anything. */
  private count(opening: Opening, socket: Socket): void {
    const same = [...opening.sockets].filter((one) => one.remoteAddress === socket.remoteAddress).length;
    if (this.opening !== opening || opening.sockets.size >= DOOR_SOCKETS || same >= ADDRESS_SOCKETS) { socket.destroy(); return; }
    opening.sockets.add(socket);
    socket.once('close', () => { opening.sockets.delete(socket); });
  }

  private linked(key: string): void {
    this.tries.delete(key);
    if (this.opening) this.leave(this.opening, key, 'every phone it was open for is linked');
  }

  /** The door is no longer open for this key; without another one it closes. */
  private leave(opening: Opening, key: string, why: string): void {
    const ask = opening.asks.get(key);
    if (!ask) return;
    clearTimeout(ask.timer);
    opening.asks.delete(key);
    if (!opening.asks.size) this.close(opening, why);
  }

  private close(opening: Opening, why: string): void {
    if (this.opening !== opening) return;
    this.opening = undefined; // from here on no key is admitted
    for (const ask of opening.asks.values()) clearTimeout(ask.timer);
    opening.asks.clear();
    for (const { server } of opening.at.values()) shut(server);
    this.deps.log().info('direct door closed', { why });
    void this.routes.endHandshakes().finally(opening.release);
  }

  private watch(nets: PhoneNets): void {
    if (this.watched === nets) return;
    this.unwatch?.();
    this.watched = nets;
    this.unwatch = nets.onChange(() => this.changed(nets));
    this.changed(nets);
  }

  /** This phone's networks may be others: a door on an address that is gone closes, and who had asked too often may ask again. */
  private changed(nets: PhoneNets): void {
    const list = nets.list();
    const print = JSON.stringify((list ?? []).filter((net) => OPENS.has(net.kind)).map((net) => [net.name, net.gateway, [...openable([net])]]));
    if (print === this.print) return;
    this.print = print;
    this.tries.clear();
    const here = openable(list), opening = this.opening;
    if (opening && [...opening.at.keys()].some((address) => !here.has(address))) this.close(opening, 'its address is gone');
  }
}

/** Listens no more and cuts what never became a WebSocket; not awaited: `close` waits for the links that stay. */
function shut(server: Server): void {
  server.close();
  server.closeAllConnections();
}
