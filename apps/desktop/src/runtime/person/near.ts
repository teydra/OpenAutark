// The person's own devices on this network, without the internet (My ID, 23.12.2026). A small question goes to every device
// here (UDP) and only a device of the same My ID that knows the asking one answers; then one dials the other (WebSocket), and
// what decides is the same as over the meeting server: both prove their device keys, and each must stand in the other's list.
// Nothing here names a person, a device or a company: question and answer hold a random value, a port and a check value over
// both (HMAC with the long form of the My ID as its key), and the device it came from is found by trying the few it may be.
// That check only keeps the network quiet. It is no proof: whoever knows the number can look its root up at the server.
// It listens only where the firewall asks nobody (calls/relay/firewall.ts), and only to addresses of this network.
// A new device that has the number asks on the same port and the same listener, with words of its own (join/near-ask.ts).
// Owns: the question, the answer, the listener. Never: whom a line is kept with (links.ts), the network of a company
// (devices/discovery.ts).

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { createServer, type Server } from 'node:http';
import { networkInterfaces } from 'node:os';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import type { Clock } from '../contracts.ts';
import { wrapWs, type SocketLike } from '../devices/channel.ts';
import { broadcastAddresses, lanSource, type UdpSocket } from '../devices/discovery.ts';
import type { Timers } from '../devices/mesh.ts';
import type { Talk } from '../devices/rendezvous/talk.ts';
import { PAIR_PATH, type Pairing } from '../devices/typed.ts';
import { loopbackOnly } from '../root/test-network.ts';
import { ASK_PATH, hearAsker, hereFor, MAX_WORD, mayAsk } from './join/near-ask.ts';
import type { First } from './join/request.ts';
import type { Way } from './links.ts';
import { MAX_OPEN, NearDoor, sourceOf } from './near-door.ts';
import { personSocket } from './person-socket.ts';
import { MOST } from './whom.ts';

export const NEAR_PORT = 47_814;
const MAX_MESSAGE = 512;
const MAX_FRAME = 8 * 1024 * 1024;
const DIAL_MS = 5_000;
/** A question can get lost, so it goes out twice. */
const AGAIN_MS = 1_000;
export { MAX_OPEN };
/** Questions looked at per second. */
export const MAX_ASKED = 50;
/** Addresses a scanned code names. */
const MAX_PLACES = 3;

export interface NearDeps {
  clock: Clock;
  timers: Timers;
  /** Whether this PC may listen without a question on its screen. */
  may(): Promise<boolean>;
  /** Tests: one address of this PC only, and where questions go. */
  bind?: string;
  targets?: () => string[];
  port?: number;
}

export interface NearAsks {
  number(): string | undefined;
  me(): Promise<object | undefined>;
  knock(asked: First & { talk: Talk }, address: string): void;
  /** Somebody at that address knows the number and got no place here. */
  full(address: string): void;
}

export interface NearHear {
  /** The long form of the My ID, and this device's fingerprint. */
  long: Promise<string>;
  self: string;
  /** Fingerprints of the devices it keeps in touch with. */
  known(): string[];
  /** True once the other side proved a known key: from then on the line takes no place of those that have proved nothing. */
  incoming(wire: SocketLike, address: string): Promise<boolean>;
  /** The device with that fingerprint is at another place than before; `way` leads there already. */
  found(fp: string): void;
  /** New devices that ask to join: the number they must know, what this device says of itself, and one request. */
  asks?: NearAsks & { take(address: string): boolean };
  /** New devices that prove the digits or a code on the own network (devices/typed.ts); it counts and bounds them itself. */
  pairs?: Pick<Pairing, 'upgrade'>;
}

type Kind = 'q' | 'a';
interface Told { t: Kind; n: string; p: number; m: string }

const tagOf = (long: string, { t, n, p }: Omit<Told, 'm'>, fp: string): string => createHmac('sha256', long).update(`wf-my-id-near-v1|${t}|${n}|${p}|${fp}`).digest('base64url');
const same = (one: string, other: string): boolean => one.length === other.length && timingSafeEqual(Buffer.from(one), Buffer.from(other));

function told(message: Buffer): Told | undefined {
  if (message.length > MAX_MESSAGE) return undefined;
  try {
    const value = JSON.parse(message.toString('utf8')) as Record<string, unknown> | null;
    const { t, n, p, m, v } = value ?? {};
    if (v !== 1 || (t !== 'q' && t !== 'a') || typeof n !== 'string' || !/^[\w-]{22}$/.test(n) || typeof m !== 'string' || !/^[\w-]{43}$/.test(m)) return undefined;
    return Number.isInteger(p) && (p as number) >= 1024 && (p as number) <= 65_535 ? { t, n, p: p as number, m } : undefined;
  } catch { return undefined; }
}

export class Near {
  readonly #deps: NearDeps;
  readonly #hear: NearHear;
  readonly #where = new Map<string, { address: string; port: number }>();
  /** Closing the HTTP server alone leaves upgrades and partly read requests alive. Proof hands a socket to its line. */
  readonly #arriving = new Set<Duplex>();
  readonly #dialling = new Set<WebSocket>();
  #http: Server | undefined;
  #answers: UdpSocket | undefined;
  #asks: UdpSocket | undefined;
  #port = 0;
  #long = '';
  #ready = false;
  /** Empty until there is somebody to ask for, and empty again when the last one goes. */
  #nonce = '';
  #second = 0;
  #asked = 0;
  #again: ReturnType<Timers['set']> | undefined;
  #stopped = false;

  constructor(deps: NearDeps, hear: NearHear) {
    this.#deps = deps;
    this.#hear = hear;
    this.way.stopOpening = () => this.stop();
    this.way.needed = (hasPeers) => {
      if (!hasPeers) this.#alone();
      else if (!this.#nonce) this.#ask();
    };
    void this.#start().catch(() => this.#shut()); // no own network then: the meeting server stays
  }

  /** The way to a device that was heard here; it is forgotten when it leads nowhere. */
  readonly way: Way = (fp) => {
    const at = this.#where.get(fp);
    if (!at || this.#stopped) return undefined;
    return new Promise<SocketLike>((resolve, reject) => {
      const ws = new WebSocket(`ws://${at.address}:${at.port}/`, { maxPayload: MAX_FRAME, handshakeTimeout: DIAL_MS, perMessageDeflate: false, followRedirects: false });
      this.#dialling.add(ws);
      const release = () => { this.#dialling.delete(ws); };
      ws.on('error', reject);
      ws.once('close', () => { release(); if (this.#where.get(fp) === at) this.#where.delete(fp); reject(new Error('closed')); });
      const wire = personSocket(ws, undefined, release);
      ws.once('open', () => resolve(wire));
    });
  };

  /** Where this PC listens now, for the code a new device scans. */
  places(): string[] {
    if (!this.#port || this.#stopped) return [];
    const bind = this.#deps.bind ?? (loopbackOnly() ? '127.0.0.1' : undefined);
    const own = bind ? [bind] : Object.values(networkInterfaces()).flatMap((list) => (list ?? []).filter(({ family, internal }) => family === 'IPv4' && !internal).map(({ address }) => address));
    return own.filter((address) => lanSource({ address, port: this.#port })).slice(0, MAX_PLACES).map((address) => `${address}:${this.#port}`);
  }

  /** This PC woke, or its network is another one. */
  refresh(): void {
    this.#where.clear();
    this.#ask();
  }

  stop(): void { this.#stopped = true; this.#shut(); }

  async #start(): Promise<void> {
    const [may, long] = await Promise.all([this.#deps.may(), this.#hear.long]);
    if (!may || this.#stopped) return;
    this.#long = long;
    const bind = this.#deps.bind ?? (loopbackOnly() ? '127.0.0.1' : undefined);
    const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME, perMessageDeflate: false, clientTracking: false });
    const joining = new WebSocketServer({ noServer: true, maxPayload: MAX_WORD, perMessageDeflate: false, clientTracking: false });
    const http = this.#http = createServer((_request, response) => { response.writeHead(404).end(); });
    const door = new NearDoor();
    http.on('connection', (socket) => {
      if (this.#http !== http || !door.arrive(socket, { address: socket.remoteAddress ?? '', port: socket.remotePort ?? 0 })) { socket.destroy(); return; }
      this.#arriving.add(socket);
      socket.once('close', () => this.#arriving.delete(socket));
    });
    http.on('upgrade', (request, socket, head) => {
      const from = { address: request.socket.remoteAddress ?? '', port: request.socket.remotePort ?? 0 };
      if (this.#http !== http || request.headers.origin !== undefined || !lanSource(from)) { socket.destroy(); return; } // a web page always says its origin
      if (request.url === PAIR_PATH && this.#hear.pairs) {
        door.free(socket); // it takes no place of a line, and #arriving ends it with the listener
        this.#hear.pairs.upgrade(request, socket, head);
        return;
      }
      const isNew = request.url?.startsWith(`${ASK_PATH}?`) === true;
      const asks = isNew ? this.#hear.asks : undefined;
      if (isNew && !(asks && mayAsk(request.url, asks.number()))) { socket.destroy(); return; } // without the number a call changes nothing
      const address = door.upgrade(socket, asks && ((source) => asks.take(source)));
      if (!address) { asks?.full(sourceOf(from.address)); socket.destroy(); return; }
      (asks ? joining : wss).handleUpgrade(request, socket, head, (ws) => {
        if (asks) hearAsker(wrapWs(ws), asks.me(), this.#deps.timers, (asked) => asks.knock(asked, address));
        else {
          const release = () => { this.#arriving.delete(socket); door.free(socket); };
          void this.#hear.incoming(personSocket(ws, socket, release), address).then((proved) => { if (proved) release(); });
        }
      });
    });
    http.maxConnections = MAX_OPEN * 2 + MOST; // and one line for each device it keeps in touch with
    http.headersTimeout = DIAL_MS;
    await new Promise<void>((resolve, reject) => { http.once('error', reject); http.listen({ port: 0, host: bind ?? '0.0.0.0' }, resolve); });
    if (this.#http !== http) { http.close(); return; }
    http.on('error', () => this.#shut());
    http.unref();
    this.#port = (http.address() as AddressInfo).port;
    this.#answers = this.#socket(this.#deps.port ?? NEAR_PORT, bind);
    this.#asks = this.#socket(0, bind, () => { this.#ready = true; this.#ask(); });
  }

  #socket(port: number, bind: string | undefined, ready?: () => void): UdpSocket {
    const socket = createSocket({ type: 'udp4', reuseAddr: true });
    socket.on('error', () => { try { socket.close(); } catch { /* closed */ } }); // taken or gone: what is left still works
    socket.on('message', (message, remote) => this.#told(message, remote));
    socket.bind(port, bind, () => { if (!bind) { try { socket.setBroadcast(true); } catch { /* one address only then */ } } ready?.(); });
    socket.unref();
    return socket as unknown as UdpSocket;
  }

  #known(): string[] {
    try { return this.#hear.known(); } catch { return []; } // the record cannot be read at the moment
  }

  #cancel(): void {
    if (this.#again !== undefined) this.#deps.timers.clear(this.#again);
    this.#again = undefined;
  }

  /** Still listening: a new device may ask to join, and a last word may still be on its way. */
  #alone(): void {
    this.#cancel();
    this.#nonce = '';
    this.#where.clear();
  }

  #ask(twice = true): void {
    if (this.#stopped || !this.#ready || !this.#asks || !this.#port) return;
    if (!this.#known().length) { this.#alone(); return; }
    this.#cancel();
    if (twice) this.#nonce = randomBytes(16).toString('base64url');
    const targets = this.#deps.targets?.() ?? (loopbackOnly() ? ['127.0.0.1'] : broadcastAddresses());
    for (const target of targets) this.#say(this.#asks, 'q', this.#nonce, this.#deps.port ?? NEAR_PORT, target);
    if (twice) this.#again = this.#deps.timers.set(() => this.#ask(false), AGAIN_MS);
  }

  #say(socket: UdpSocket | undefined, t: Kind, n: string, port: number, address: string): void {
    const line = { t, n, p: this.#port };
    try { socket?.send(Buffer.from(JSON.stringify({ v: 1, ...line, m: tagOf(this.#long, line, this.#hear.self) })), port, address, () => undefined); } catch { /* the network is gone */ }
  }

  #told(message: Buffer, remote: { address: string; port: number }): void {
    if (this.#stopped || !lanSource(remote) || !this.#room()) return;
    const line = told(message);
    const here = !line && this.#hear.asks && message.length <= MAX_MESSAGE ? hereFor(message, () => this.#hear.asks?.number(), this.#port) : undefined;
    if (here) try { this.#answers?.send(here, remote.port, remote.address, () => undefined); } catch { /* the network is gone */ }
    if (!line || (line.t === 'a' && line.n !== this.#nonce)) return;
    const from = this.#known().find((fp) => same(tagOf(this.#long, line, fp), line.m));
    if (!from) return; // not one of this person's, or one this device does not know yet
    if (line.t === 'q') this.#say(this.#answers, 'a', line.n, remote.port, remote.address);
    const before = this.#where.get(from);
    this.#where.set(from, { address: remote.address, port: line.p });
    if (before?.address !== remote.address || before.port !== line.p) this.#hear.found(from);
  }

  #room(): boolean {
    const second = Math.floor(this.#deps.clock.now() / 1_000);
    if (second !== this.#second) { this.#second = second; this.#asked = 0; }
    return ++this.#asked <= MAX_ASKED;
  }

  #shut(): void {
    this.#ready = false;
    this.#alone();
    for (const socket of [this.#answers, this.#asks]) { try { socket?.close(); } catch { /* closed */ } }
    this.#answers = this.#asks = undefined;
    this.#http?.close();
    this.#http = undefined;
    for (const ws of this.#dialling) try { ws.terminate(); } catch { /* gone */ }
    this.#dialling.clear();
    for (const socket of this.#arriving) socket.destroy();
    this.#arriving.clear();
  }
}
