// Serves the apps from before 0.3.77-beta.6 (the server as it was in 0.3.77-beta.5), beside the direct-only one (../relay.ts):
// ../both.ts joins the two. An app that says `directOnly` in its hello is handed over before it is registered here, so nothing
// of it can go through a tunnel. This folder goes once no app from before is in use.
//
// Workforce meeting server (self-hostable, in memory but for the numbers of people below): Workforce PCs that cannot reach each
// other directly meet here and exchange where they are, then talk directly. A device registers
// under its public key (signed challenge) with the fingerprints of the devices it has pinned and
// its peer listener port; the server builds its public address from the source it sees and the
// port, and shares it – with the box key – only between two devices that pinned each other
// (presence). When no direct path answers, a tunnel forwards opaque binary frames (the devices'
// own end-to-end-encrypted peer channel) as the last fallback – within a daily byte budget per device key, per client
// source and in total. Past the budget of a device or a source its tunnels stay and new ones open as before, but what it
// sends goes through the slow lane (slow-lane.ts, 23.12.2026: nobody who needs the tunnel is cut off). Past the total, or
// while `tunnels` is off (the emergency stop, RELAY_TUNNELS=off), a tunnel still opens but only as a small signalling
// tunnel (SIGNAL_BYTES, one per minute per key and source): enough for the devices to agree on a direct (WebRTC) path
// through it, never enough to carry their data. Devices that accept connection
// requests are also found by their Remote ID (B-084: also by the codes their chains prove – Eine-ID 22.11.2026: up to two,
// company ID and my ID; a found entry carries the chain that proves the code searched, the shortest chains first and PCs of the
// same depth in turns – only PCs online and findable are listed, none is first for having connected or paired first), and
// sealed connect messages are passed to them
// (rate-limited per key and per client source); each carries an opaque per-source tag (HMAC of
// the source under a per-process secret, never the address) so the target PC counts requests per
// real source. Nothing here can accept a request – the person on the target PC does.
// It listens on its own port, or (noServer) is mounted on another program's HTTP server, which hands
// it the WebSocket upgrades of its path (e.g. /autark on the TeleCoding relay: one host for both).
// Keepalive: a ping per interval, and (30.11.2026) the text beat to every registered device, which echoes it – inbound data
// for a host that sleeps without it (protocol.ts BEAT); a connection that answered neither ping nor anything else ends.
// identity-sync P5 (30.11.2026), protocol 2 (company.ts): a device registers with its company certificate as well; two
// devices see each other (presence, tunnels) when they pin each other – or belong to the same company and neither is named
// removed by a device of it. A protocol-2 device is found under its Company ID and the Personal IDs it names, never under a
// Remote ID of its own; presence of a company device carries its key and certificate. The challenge says `max: 2`; a
// client of protocol 1 is served exactly as before.
// Media relay (22.12.2026): a device in a call may ask for a login to the TURN relay this server's operator named (turn.ts):
// a device of a company, or the host of a meeting while a guest has a tunnel to it (the host passes the login on to the
// people it let in). Logins count per key, per source and in total per UTC day.
// Numbers of people ("My ID", 23.12.2026): with a number store (numbers.ts) a device takes a number for its person and then
// answers for it, on a connection of its own that is found under that number alone; new devices ask to join (asks.ts). The
// challenge says `numbers: 1`. Every older ID is found and served exactly as before.
// Owns: connections, registration, the pin/company presence graph with addresses, tunnel and request
// forwarding, limits and keepalive pings and beats. Never: stores anything (the number store keeps a person's number, the
// hash of its root key and its state, nothing about a device), logs keys/addresses/content, decrypts, or shares anything between
// devices that neither pin each other nor share a company.

import { createHmac, randomBytes, randomInt } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { Duplex } from 'node:stream';
import type { WebSocket, WebSocketServer } from 'ws';
import { Bucket, DayCounter, DEFAULT_LIMITS, KeyedBuckets, sourceOf, wideOf, type Limits } from './limits.ts';
import {
  BEAT, DATA_HEADER, MAX_DATA_PAYLOAD, PROTOCOL, PROTOCOL_V2, b64url, boxText, chainCodes, fingerprintOf, helloText, isFingerprint, isRef, key32,
  newChallenge, opaque, parseControl, peerList, remoteIdOf, signed, tunnelOf, type Frame, type Proven,
} from './protocol.ts';
import { SlowLane } from './slow-lane.ts';
import { appOf, createCounts, useOf, type Counts } from '../counts.ts';
import { membershipOf, removedOf, type Membership } from '../company.ts';
import { TTL_SECONDS, type TurnIssuer } from './turn.ts';
import { createNumbers, isPersonNumber, personOf, type NumberAnswer, type NumberStore, type PersonProof } from '../numbers.ts';
import { createAsks } from './asks.ts';
import type { Relay as DirectRelay } from '../relay.ts';
import type { Rings } from '../apns.ts';

export interface RelayOptions {
  port?: number;
  host?: string;
  limits?: Partial<Limits>;
  /** Behind a reverse proxy (TLS termination): take the client address from X-Forwarded-For. */
  trustProxy?: boolean;
  /**
   * With trustProxy: the header the proxy puts the client address in (default x-forwarded-for, its
   * last entry). Behind Cloudflare (Render) `cf-connecting-ip` – there X-Forwarded-For ends with a
   * Cloudflare address. Without the header the socket address counts.
   */
  ipHeader?: string;
  /** false: the emergency stop (RELAY_TUNNELS=off) – only signalling tunnels; meeting, presence and Connect go on. */
  tunnels?: boolean;
  /** Where logins for the media relay come from (turn.ts turnFromEnv); absent: this server has none. */
  turn?: TurnIssuer;
  /** Where the numbers of people are kept (number-store.ts numbersFromEnv); absent: this server gives out none. */
  numbers?: NumberStore;
  /** The direct-only server: takes over every connection whose hello says `directOnly`. */
  direct?: Pick<DirectRelay, 'adopt'>;
  /** Rings locked iPhones – only the direct-only part does (../relay.ts); this one just says so in its challenge. */
  rings?: Rings;
  /** Mounted on another HTTP server instead of listening: that server passes upgrades to `handleUpgrade`. */
  noServer?: boolean;
  /** Where uses are counted (counts.ts), when another server counts into the same; absent: its own, into `numbers` if it can. */
  counts?: Counts;
  log?: (message: string, data?: Record<string, number | string>) => void;
  now?: () => number;
  /** The `ws` server class (default: this package's dependency; tests elsewhere may pass their own copy). */
  WebSocketServer?: typeof WebSocketServer;
}

export interface Relay {
  /** The port it listens on (0 when mounted). */
  port: number;
  stats(): { connections: number; devices: number; tunnels: number; pairs: number; tunnelBytesToday: number; slowTunnels: number; slowBytesToday: number; slowHeldBytes: number; budgetsReachedToday: number; tunnelsOn: boolean; turnToday: number; turnOn: boolean; numbersOn: boolean };
  /** Mounted (noServer): takes one WebSocket upgrade from the host server. */
  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void;
  close(): Promise<void>;
}

interface Conn {
  ws: WebSocket;
  /** The client source limits count under (limits.ts sourceOf). */
  source: string;
  /** The same for the numbers of people (limits.ts wideOf). */
  wide: string;
  /** The client address as seen (for the public address it is reached on). */
  ip: string;
  /** Its peer listener port (hello / update), 0 = none. */
  port: number;
  challenge: string;
  fp?: string;
  pub?: string;
  box?: string;
  boxSig?: string;
  peers: Set<string>;
  findable: boolean;
  /** The IDs it is found under while findable: its own Remote ID and (B-084, Eine-ID) the codes its chains prove; P5: a company device its Company ID and Personal IDs. */
  ids: Set<string>;
  codes: Proven[];
  /** P5 (protocol 2): its company, certificate and the Personal IDs it answers for; the removed fingerprints it names. */
  member?: Membership;
  removed: Set<string>;
  /** The person whose number it answers for (`have` said yes); it is then found under that number alone. */
  person?: PersonProof;
  /** For the counts (counts.ts): the app version of its hello, and whether a browser or app window opened the socket. */
  app?: string;
  page: boolean;
  /** Its hello named no user of a company, as a courier's does. */
  bare?: boolean;
  /** A number command of it is with the database (one at a time). `hide`: it said meanwhile that it is not to be found. */
  numbering?: { hide: boolean };
  /** The devices it has presence for now (pins or company). */
  seen: Set<Conn>;
  tunnels: Set<number>;
  control: Bucket;
  bytes: Bucket;
  /** Out of byte tokens (a one-shot timer resumes it). */
  paused: boolean;
  /** Waits for a lagging receiver (its send-callback resumes it; stallMs closes that tunnel). */
  stalled?: { on: Conn; tid: number; timer: ReturnType<typeof setTimeout> };
  /** Frames that wait for their turn in the slow lane, per tunnel in the order they came; the tunnel that goes next is first. */
  held: Map<number, Buffer[]>;
  heldBytes: number;
  /** As much of it waits there as may: nothing more is read from it. */
  full: boolean;
  /** Senders that wait for this connection's send buffer to drain. */
  waiters: Set<Conn>;
  alive: boolean;
  helloTimer?: ReturnType<typeof setTimeout>;
}

/** `left`: a signalling tunnel's remaining bytes (absent: a full tunnel). `closing`: its sender closed it, what waits goes first. */
interface Tunnel { a: Conn; b: Conn; left?: number; closing?: boolean }

interface Pending { from: Conn; ref: number; to: Conn; timer: ReturnType<typeof setTimeout> }

const ERROR_CODE = /^[a-z_]{1,20}$/;
/** Bytes a signalling tunnel carries (opened past a budget or while tunnels are off): handshake and WebRTC offer/answer. */
export const SIGNAL_BYTES = 64 * 1024;
/** What a frame that waits in the slow lane costs beside its bytes: a flood of tiny ones may not fill the memory either. */
const FRAME_COST = 256;
/** A device may fill this part of what is still free of the slow lane's memory, and always this part of all of it (128 KiB). */
const HELD_OF_FREE = 1 / 4;
const HELD_AT_LEAST = 1 / 512;
/** How often the slow lane looks whose turn it is; at every tenth look the devices that wait in it hear a sign of life. */
const TURNS_MS = 100;
const SIGN_EVERY = 10;

export async function createRelay(options: RelayOptions = {}): Promise<Relay> {
  const Server = options.WebSocketServer ?? (await import('ws')).WebSocketServer;
  const limits: Limits = { ...DEFAULT_LIMITS, ...options.limits };
  const now = options.now ?? Date.now;
  const log = options.log ?? (() => undefined);
  const conns = new Set<Conn>();
  const perIp = new Map<string, number>();
  const byFp = new Map<string, Conn>();
  const byRemoteId = new Map<string, Set<Conn>>();
  /** P5: the registered devices of each company (by company key). */
  const byCompany = new Map<string, Set<Conn>>();
  /** How often each ID was searched: PCs of the same chain depth take turns at the front of the answer (see find). */
  const searchesOf = new Map<string, number>();
  const tunnels = new Map<number, Tunnel>();
  const pairs = new Map<number, Pending>();
  const registrations = new KeyedBuckets(limits.registrationsPerMinute, now);
  const finds = new KeyedBuckets(limits.findsPerMinute, now);
  const pairsOut = new KeyedBuckets(limits.pairsPerMinute, now);
  const pairsIn = new KeyedBuckets(limits.pairsInPerMinute, now);
  const tunnelsOn = options.tunnels !== false;
  const signals = new KeyedBuckets(1, now); // signalling tunnels: one per minute per key and per source
  const day = new DayCounter(now); // tunnel bytes today: per `k:<key>`, per `s:<source>` and under '*' in total; 'slow': those of the slow lane, 'reached': budgets used up
  const lane = new SlowLane(limits, now);
  /** The devices with frames that wait in the slow lane, the one that goes next first; all their bytes; the clock of it. */
  const holding = new Set<Conn>();
  let heldBytes = 0;
  let turning: ReturnType<typeof setInterval> | undefined;
  let looks = 0;
  const logins = new DayCounter(now); // media relay logins today, under the same keys
  let spentLogged = '';
  const secret = randomBytes(32); // per process: tags cannot be linked across restarts
  const tagOf = (conn: Conn) => createHmac('sha256', secret).update(conn.source).digest('hex').slice(0, 16);
  /** Bucket keys of one connection: its device key and its client source. */
  const keysOf = (conn: Conn) => [`k:${conn.fp}`, `s:${conn.source}`];
  let nextTunnel = 1;
  let nextPair = 1;

  const numbers = options.numbers && createNumbers({ store: options.numbers, limits, now, log });
  const counts = options.counts ?? createCounts({ store: options.numbers, log, now });

  const send = (conn: Conn, frame: Frame) => {
    // It reads nothing and its answers pile up here: ended. Tunnel data stops at maxBufferedBytes already, so a slow reader stays.
    if (conn.ws.bufferedAmount > limits.maxBufferedBytes + 1024 * 1024) { conn.ws.terminate(); return; }
    try { conn.ws.send(JSON.stringify(frame)); } catch { /* closing */ }
  };
  const fail = (conn: Conn, code: string, ref?: number, wait?: number) => send(conn, { t: 'error', code, ...(ref !== undefined ? { ref } : {}), ...(wait !== undefined ? { wait } : {}) });
  const asks = createAsks<Conn>({ limits, now, device: (fp) => byFp.get(fp), send, fail });
  const mutual = (a: Conn, b: Conn) => a !== b && Boolean(a.fp && b.fp) && a.peers.has(b.fp!) && b.peers.has(a.fp!);
  /** P5: a device of `company` names `fp` removed. */
  const removedIn = (company: string, fp: string) => [...(byCompany.get(company) ?? [])].some((other) => other.removed.has(fp));
  const sameCompany = (a: Conn, b: Conn) => Boolean(a.member && b.member && a.member.company === b.member.company && !removedIn(a.member.company, a.fp!) && !removedIn(a.member.company, b.fp!));
  /** Two devices that see each other: mutual pins, or (P5) one company and neither named removed there. */
  const visible = (a: Conn, b: Conn) => a !== b && Boolean(a.fp && b.fp) && (mutual(a, b) || sameCompany(a, b));
  const entry = (conn: Conn) => ({ fp: conn.fp, box: conn.box, boxSig: conn.boxSig, ...(conn.port ? { addrs: [addressOf(conn.ip, conn.port)] } : {}), ...(conn.member ? { pub: conn.pub, cert: conn.member.cert } : {}) });
  const presence = (to: Conn, about: Conn, online: boolean) => send(to, { t: 'presence', ...(online ? entry(about) : { fp: about.fp }), online });

  /** Presence between `a` and `b` follows `visible` (both hear a change; tunnels between them end when they stop seeing each other). */
  function refreshPair(a: Conn, b: Conn): void {
    const is = visible(a, b);
    if (is === a.seen.has(b)) return;
    if (is) { a.seen.add(b); b.seen.add(a); } else { a.seen.delete(b); b.seen.delete(a); cutBetween(a, b); }
    presence(a, b, is);
    presence(b, a, is);
  }

  /** The devices whose presence with `conn` may change: those it pins, those that pin it, its company, those it sees. */
  function around(conn: Conn): Set<Conn> {
    const out = new Set<Conn>(conn.seen);
    for (const fp of conn.peers) { const other = byFp.get(fp); if (other) out.add(other); }
    for (const other of byFp.values()) if (conn.fp && other.peers.has(conn.fp)) out.add(other);
    for (const other of conn.member ? byCompany.get(conn.member.company) ?? [] : []) out.add(other);
    out.delete(conn);
    return out;
  }

  /** Every pair of a company again (a removed list changed there). */
  function refreshCompany(company: string | undefined): void {
    const members = [...(company ? byCompany.get(company) ?? [] : [])];
    for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) refreshPair(members[i], members[j]);
  }

  /** P5: a new membership and removed list for `conn` (hello or update); its company's groups and presence follow. */
  function setMember(conn: Conn, member: Membership | undefined, removed: Set<string>): void {
    const before = conn.member?.company;
    if (before && before !== member?.company) { const set = byCompany.get(before); set?.delete(conn); if (set && !set.size) byCompany.delete(before); }
    conn.member = member;
    const changedRemoved = [...removed].join() !== [...conn.removed].join();
    conn.removed = removed;
    if (member) byCompany.set(member.company, (byCompany.get(member.company) ?? new Set<Conn>()).add(conn));
    if (before && before !== member?.company) refreshCompany(before);
    if (changedRemoved || before !== member?.company) refreshCompany(member?.company);
  }

  function closeTunnel(tid: number, notify: Conn | undefined, code = 'closed'): void {
    const tunnel = tunnels.get(tid);
    if (!tunnel) return;
    tunnels.delete(tid);
    tunnel.a.tunnels.delete(tid);
    tunnel.b.tunnels.delete(tid);
    for (const end of [tunnel.a, tunnel.b]) while (end.held.has(tid)) unhold(end, tid);
    for (const end of [tunnel.a, tunnel.b]) if (end === notify || notify === undefined) send(end, { t: 'closed', tid, code });
  }

  /** Closes every tunnel between two devices (they no longer pin each other). */
  function cutBetween(a: Conn, b: Conn): void {
    for (const tid of [...a.tunnels]) {
      const tunnel = tunnels.get(tid);
      if (tunnel && (tunnel.a === b || tunnel.b === b)) closeTunnel(tid, undefined, 'forbidden');
    }
  }

  /** The IDs a findable device is found under: a person's device their number alone; protocol 1 its Remote ID and chain codes; P5 a company device its Company ID and Personal IDs. */
  function index(conn: Conn): void {
    for (const id of conn.ids) { const set = byRemoteId.get(id); set?.delete(conn); if (set && !set.size) { byRemoteId.delete(id); searchesOf.delete(id); } }
    const ids = conn.person ? [conn.person.number] : conn.member ? [conn.member.companyId, ...conn.member.answers.keys()] : conn.fp ? [remoteIdOf(conn.fp), ...conn.codes.map((proven) => proven.code)] : [];
    conn.ids = new Set(conn.findable && conn.fp ? ids : []);
    for (const id of conn.ids) byRemoteId.set(id, (byRemoteId.get(id) ?? new Set<Conn>()).add(conn));
  }

  /** New pin list: presence changes (and cut tunnels) for every device whose visibility changed. */
  function setPeers(conn: Conn, next: Set<string>): void {
    const before = around(conn);
    conn.peers = next;
    for (const other of new Set([...before, ...around(conn)])) refreshPair(conn, other);
  }

  function register(conn: Conn, frame: Frame): void {
    if (!registrations.take(conn.source)) { // a fresh key per connection must not reset the limits
      fail(conn, 'rate_limited');
      conn.ws.close(1013, 'busy');
      return;
    }
    const pub = key32(frame.pub);
    const box = key32(frame.box);
    const peers = peerList(frame.peers ?? []);
    if ((frame.v !== PROTOCOL && frame.v !== PROTOCOL_V2) || !pub || !box || !peers || !signed(pub, helloText(conn.challenge), frame.sig) || !opaque(frame.boxSig, 128)) {
      fail(conn, 'bad_request');
      conn.ws.close(4000, 'bad hello');
      return;
    }
    clearTimeout(conn.helloTimer);
    const fp = fingerprintOf(pub);
    const old = byFp.get(fp);
    if (old) { old.ws.close(4009, 'replaced'); drop(old); }
    const member = frame.v === PROTOCOL_V2 ? membershipOf(frame, pub) : undefined; // P5: a device of a company
    Object.assign(conn, { app: appOf(frame.app), bare: Array.isArray(frame.users) && !frame.users.length, fp, pub: b64url(pub), box: b64url(box), boxSig: frame.boxSig as string, findable: frame.findable === true, port: portOf(frame.port), peers, codes: member ? [] : chainCodes(frame, fp), member, removed: member ? removedOf(frame.removed) : new Set<string>() });
    byFp.set(fp, conn);
    if (member) byCompany.set(member.company, (byCompany.get(member.company) ?? new Set<Conn>()).add(conn));
    index(conn);
    const online = [...around(conn)].filter((other) => visible(conn, other));
    for (const other of online) { conn.seen.add(other); other.seen.add(conn); }
    send(conn, { t: 'ready', fp, online: online.map(entry) });
    counts.add('sign-in', conn);
    for (const other of online) presence(other, conn, true);
    if (conn.removed.size) refreshCompany(member?.company); // its removed list may hide devices of its company from each other
  }

  /**
   * Whose place in the slow lane a device has: its own once its own budget is used up, that of its address while only that
   * one is (so new keys behind one address bring no place of their own); undefined: within its budgets.
   */
  const slowed = (conn: Conn) => keysOf(conn).find((key) => day.get(key) >= limits.tunnelBytesPerDay);
  /** All devices together used up the day's total: the cost ceiling. */
  const spent = () => day.get('*') >= limits.tunnelBytesPerDayTotal;

  function open(conn: Conn, frame: Frame): void {
    const ref = frame.ref;
    if (!isRef(ref)) return fail(conn, 'bad_request');
    const other = isFingerprint(frame.to) ? byFp.get(frame.to) : undefined;
    if (!other || !visible(conn, other)) return fail(conn, 'unavailable', ref);
    if (conn.tunnels.size >= limits.maxTunnelsPerConnection || other.tunnels.size >= limits.maxTunnelsPerConnection) return fail(conn, 'limit', ref);
    const held = !tunnelsOn ? 'off' : spent() ? 'quota' : undefined;
    if (held && !signals.takeAll(keysOf(conn))) return fail(conn, held, ref);
    if (frame.e !== undefined && !opaque(frame.e, 64)) return fail(conn, 'bad_request', ref);
    if (frame.es !== undefined && !opaque(frame.es, 128)) return fail(conn, 'bad_request', ref);
    const tid = nextTunnel;
    nextTunnel = nextTunnel >= 0xffff_fff0 ? 1 : nextTunnel + 1;
    tunnels.set(tid, { a: conn, b: other, ...(held ? { left: SIGNAL_BYTES } : {}) });
    conn.tunnels.add(tid);
    other.tunnels.add(tid);
    send(conn, { t: 'opened', ref, tid, ...(held ? { held } : {}) });
    counts.add(useOf(conn, other), conn);
    // e: the opener's ephemeral key, es: its device key's signature over it (checked by the receiver).
    send(other, { t: 'incoming', tid, from: conn.fp, ...(frame.e ? { e: frame.e } : {}), ...(frame.es ? { es: frame.es } : {}) });
  }

  /**
   * What proves `id` for a found device: Eine-ID 22.11.2026 its chain (none: its own Remote ID); P5 its certificate, and
   * `as` – the user whose Personal ID it is (none: the Company ID).
   */
  const proof = (other: Conn, id: string) => {
    if (other.member) { const as = other.member.answers.get(id); return { cert: other.member.cert, ...(as !== undefined ? { as } : {}) }; }
    const proven = other.codes.find((entry) => entry.code === id);
    return proven ? { chain: proven.chain } : {};
  };
  /** How far a device is from `id` (0 first): a chain's length; P5 a Personal ID's own user's devices before the CEOs' devices that answer for it. */
  const depth = (other: Conn, id: string) => {
    if (other.member) { const as = other.member.answers.get(id); return as === undefined || as === other.member.cert.user ? 0 : 1; }
    return other.codes.find((entry) => entry.code === id)?.chain.links.length ?? 0;
  };
  /** P5: a company device another device of its company names removed is found under no ID. */
  const listed = (other: Conn) => !other.member || !removedIn(other.member.company, other.fp!);

  /**
   * The devices that answer for a person's number, each with the signatures that go back to its root key. Nobody online: the
   * same answer whether the number is free or its devices are off (the database is not asked). At random, one behind every
   * address before a second one behind any, and few behind one address: a device that was removed from the list still has its
   * signatures and could fill the answer with itself.
   */
  function findPerson(conn: Conn, ref: number, id: string): void {
    const held = numbers?.search(conn.wide);
    if (held) return fail(conn, held.error, ref, held.wait);
    const online = [...(byRemoteId.get(id) ?? [])].filter((other) => other !== conn && other.person);
    if (!online.length) numbers?.missed(conn.wide);
    const named: Conn[] = [];
    const behind = new Map<string, Conn[]>();
    for (const other of online) behind.set(other.wide, [...(behind.get(other.wide) ?? []), other]);
    for (let round = 0; round < limits.maxNamedPerAddress; round++) {
      const left = [...behind.values()].filter((devices) => devices.length);
      while (left.length && named.length < limits.maxNamed) {
        const [devices] = left.splice(randomInt(left.length), 1);
        named.push(...devices.splice(randomInt(devices.length), 1));
      }
    }
    send(conn, { t: 'found', ref, ...(named.length ? { root: named[0].person!.root } : {}), entries: named.map((other) => ({ pub: other.pub, box: other.box, boxSig: other.boxSig, links: other.person!.links })) });
    if (!conn.page) counts.add('typed-number', conn); // a page searches on its way to a meeting: it counts as guest
  }

  function find(conn: Conn, frame: Frame): void {
    if (!isRef(frame.ref)) return fail(conn, 'bad_request');
    if (typeof frame.id !== 'string' || !/^\d{9}$/.test(frame.id)) return fail(conn, 'bad_request', frame.ref);
    if (numbers && isPersonNumber(frame.id)) return findPerson(conn, frame.ref, frame.id);
    if (!finds.takeAll(keysOf(conn))) return fail(conn, 'rate_limited', frame.ref);
    const id = frame.id;
    // Only PCs that are online and findable are in byRemoteId, so every entry answers now. Shortest chain first (the company's
    // own PCs before members' PCs); PCs of the same depth take turns at the front, so no PC is first merely for having
    // connected first (0.3.20, "no PC outranks another"). The order never changes which PCs are listed within a depth.
    const online = [...(byRemoteId.get(id) ?? [])].filter((other) => other !== conn && listed(other)).sort((a, b) => depth(a, id) - depth(b, id));
    const turn = searchesOf.get(id) ?? 0;
    if (online.length) searchesOf.set(id, (turn + 1) % 1_000_000);
    const found: Conn[] = [];
    for (let from = 0; from < online.length;) {
      let to = from;
      while (to < online.length && depth(online[to], id) === depth(online[from], id)) to++;
      const level = online.slice(from, to);
      const shift = turn % level.length;
      found.push(...level.slice(shift), ...level.slice(0, shift));
      from = to;
    }
    found.length = Math.min(found.length, 4);
    send(conn, { t: 'found', ref: frame.ref, entries: found.map((other) => ({ pub: other.pub, box: other.box, boxSig: other.boxSig, ...proof(other, id) })) });
    if (!conn.page && frame.fp === undefined) counts.add('typed-number', conn); // with `fp`: a later step of the same search
  }

  function pair(conn: Conn, frame: Frame): void {
    const ref = frame.ref;
    if (!isRef(ref)) return fail(conn, 'bad_request');
    if (!isFingerprint(frame.to) || !opaque(frame.e, 64) || !opaque(frame.c, 22_000)) return fail(conn, 'bad_request', ref);
    const target = byFp.get(frame.to);
    if (!target || target === conn || !target.findable || target.person) return fail(conn, 'unavailable', ref); // a person's device takes `ask`
    let open = 0;
    for (const pending of pairs.values()) if (pending.from === conn) open++;
    if (open >= limits.maxPendingPairs || !pairsOut.takeAll(keysOf(conn)) || !pairsIn.take(target.fp!)) return fail(conn, 'rate_limited', ref);
    const rid = nextPair++;
    const timer = setTimeout(() => { if (pairs.delete(rid)) fail(conn, 'timeout', ref); }, limits.pairTimeoutMs);
    timer.unref?.();
    pairs.set(rid, { from: conn, ref, to: target, timer });
    send(target, { t: 'pair', ref: rid, from: conn.fp, src: tagOf(conn), e: frame.e, c: frame.c });
  }

  function pairReply(conn: Conn, frame: Frame): void {
    const pending = isRef(frame.ref) ? pairs.get(frame.ref) : undefined;
    if (!pending || pending.to !== conn) return;
    clearTimeout(pending.timer);
    pairs.delete(frame.ref as number);
    if (opaque(frame.c, 22_000)) send(pending.from, { t: 'pairReply', ref: pending.ref, c: frame.c });
    else send(pending.from, { t: 'pairReply', ref: pending.ref, error: typeof frame.error === 'string' && ERROR_CODE.test(frame.error) ? frame.error : 'failed' });
  }

  /**
   * A login for the media relay. Counted before the provider is asked, so a burst cannot run past the ceiling; one that
   * brought nothing is given back.
   */
  async function turn(conn: Conn, frame: Frame): Promise<void> {
    if (!isRef(frame.ref)) return fail(conn, 'bad_request');
    const ref = frame.ref as number;
    if (!options.turn) return fail(conn, 'no_relay', ref);
    if (!conn.member && !(conn.findable && conn.tunnels.size)) return fail(conn, 'forbidden', ref);
    const keys = keysOf(conn);
    if (keys.some((key) => logins.get(key) >= limits.turnPerDay) || logins.get('*') >= limits.turnPerDayTotal) return fail(conn, 'quota', ref);
    const count = (amount: number) => { for (const key of [...keys, '*']) logins.add(key, amount); };
    count(1);
    try {
      send(conn, { t: 'turn', ref, servers: await options.turn(), ttl: TTL_SECONDS });
    } catch (error) {
      count(-1);
      log('no media relay login', { reason: error instanceof Error ? error.message.slice(0, 120) : 'unknown' });
      fail(conn, 'no_relay', ref);
    }
  }

  /**
   * "I take this number" and "I have it, I am set up" (numbers.ts). After a yes to the second this connection answers for the
   * number. Not on a connection of a company: that one would tell a stranger who types the number which company it is.
   */
  async function number(conn: Conn, frame: Frame, command: 'take' | 'have'): Promise<void> {
    if (!isRef(frame.ref)) return fail(conn, 'bad_request');
    const ref = frame.ref;
    if (!numbers) return fail(conn, 'no_numbers', ref);
    if (conn.member) return fail(conn, 'forbidden', ref);
    if (conn.numbering) return fail(conn, 'busy', ref, 1);
    const answer = (value: NumberAnswer) => ('yes' in value ? send(conn, { t: 'number', ref, yes: value.yes }) : fail(conn, value.error, ref, value.wait));
    const held = numbers.command(conn.wide);
    if (held) return answer(held);
    const person = personOf(frame.person, conn.fp!);
    if (!person) return fail(conn, 'bad_request', ref);
    const during = conn.numbering = { hide: false };
    const value = await numbers[command](person, conn.wide);
    conn.numbering = undefined;
    if (!conns.has(conn)) return; // gone while the database was asked
    if (conn.member) return fail(conn, 'forbidden', ref); // became a company's meanwhile
    if (command === 'have' && 'yes' in value && value.yes) {
      if (conn.person && conn.person.number !== person.number) asks.drop(conn);
      conn.person = person;
      conn.findable = !during.hide;
      index(conn);
    }
    answer(value);
  }

  function control(conn: Conn, data: Buffer): void {
    if (!conns.has(conn)) return; // replaced or gone: what still comes until its socket is closed counts no more
    conn.alive = true; // traffic proves the connection (a paused reader may read its pong late)
    if (conn.fp && data.length < 32 && parseControl(data)?.t === BEAT) return; // the echo of a beat: nothing to answer, and not counted in its rate
    if (!conn.control.take()) { fail(conn, 'rate_limited'); return; }
    const frame = parseControl(data);
    if (!frame) { fail(conn, 'bad_request'); return; }
    if (!conn.fp) {
      if (frame.t === 'hello' && frame.directOnly === true && options.direct) {
        drop(conn); // from here on its messages count only there
        options.direct.adopt(conn.ws, conn.ip, conn.challenge, data, conn.page);
      } else if (frame.t === 'hello') register(conn, frame);
      else conn.ws.close(4000, 'hello first');
      return;
    }
    switch (frame.t) {
      case 'update': {
        const peers = peerList(frame.peers);
        if (!peers) return fail(conn, 'bad_request');
        setPeers(conn, peers);
        const findable = typeof frame.findable === 'boolean' ? frame.findable : conn.findable;
        if (conn.numbering && typeof frame.findable === 'boolean') conn.numbering.hide = !findable;
        // P5: a protocol-2 device's update carries its certificate, users and removed list again (absent: as it was)
        const member = conn.person ? undefined : frame.cert !== undefined ? membershipOf(frame, Buffer.from(conn.pub!, 'base64url')) : conn.member;
        const codes = member ? [] : chainCodes(frame, conn.fp);
        const ids = (value: Pick<Conn, 'member' | 'codes'>) => [value.member?.companyId, ...(value.member?.answers.keys() ?? []), ...value.codes.map((proven) => proven.code)].join();
        const moved = findable !== conn.findable || ids({ member, codes }) !== ids(conn);
        conn.findable = findable;
        conn.codes = codes;
        if (member || conn.member) setMember(conn, member, frame.removed !== undefined ? removedOf(frame.removed) : conn.removed);
        if (moved) index(conn);
        const port = portOf(frame.port);
        if (port !== conn.port) {
          conn.port = port; // the devices that see it learn the new address
          for (const other of conn.seen) presence(other, conn, true);
        }
        return;
      }
      case 'open': return open(conn, frame);
      case 'close': {
        const tunnel = Number.isInteger(frame.tid) ? tunnels.get(frame.tid as number) : undefined;
        if (tunnel && (tunnel.a === conn || tunnel.b === conn)) {
          if (conn.held.has(frame.tid as number)) tunnel.closing = true; // what it sent before still arrives
          else closeTunnel(frame.tid as number, tunnel.a === conn ? tunnel.b : tunnel.a);
        }
        return;
      }
      case 'find': return find(conn, frame);
      case 'pair': return pair(conn, frame);
      case 'pairReply': return pairReply(conn, frame);
      case 'turn': return void turn(conn, frame);
      case 'take': case 'have': return void number(conn, frame, frame.t);
      case 'ask': return asks.ask(conn, frame);
      case 'say': return asks.say(conn, frame);
      case 'end': return asks.end(conn, frame);
      default: return fail(conn, 'bad_request');
    }
  }

  /** Not read right now: out of byte tokens, its receiver lags, or as much as may waits in the slow lane. */
  const unread = (conn: Conn) => conn.paused || conn.full || Boolean(conn.stalled);

  /** Reads from a sender only while nothing of that holds (backpressure, nothing dropped). */
  function flow(conn: Conn): void {
    try { if (unread(conn)) conn.ws.pause(); else conn.ws.resume(); } catch { /* closing */ }
  }

  function unstall(conn: Conn): void {
    if (!conn.stalled) return;
    clearTimeout(conn.stalled.timer);
    conn.stalled.on.waiters.delete(conn);
    conn.stalled = undefined;
    flow(conn);
  }

  /** The receiver's socket took a frame: senders waiting for it go on once its buffer is low again. */
  function drained(receiver: Conn): void {
    if (!receiver.waiters.size || receiver.ws.bufferedAmount > limits.lowBufferedBytes) return;
    for (const sender of [...receiver.waiters]) unstall(sender);
  }

  function data(conn: Conn, frame: Buffer): void {
    if (!conns.has(conn)) return; // handed over, replaced or gone
    if (!conn.fp) { conn.ws.close(4000, 'hello first'); return; }
    conn.alive = true;
    const tid = tunnelOf(frame);
    const tunnel = tid !== undefined ? tunnels.get(tid) : undefined;
    if (!tunnel || (tunnel.a !== conn && tunnel.b !== conn)) return; // closed a moment ago
    if (tunnel.closing) return;
    if (tunnel.left === undefined && (conn.held.has(tid!) || slowed(conn))) hold(conn, tid!, frame);
    else pass(conn, tid!, tunnel, frame);
    const wait = conn.bytes.spend(frame.length);
    if (wait > 0 && !conn.paused) {
      conn.paused = true;
      flow(conn); // the sender's TCP window fills instead of the relay's memory
      const timer = setTimeout(() => { conn.paused = false; flow(conn); }, Math.min(wait, 10_000));
      timer.unref?.();
    }
  }

  /** Passes one frame on to the other end and counts it: on the sender's key and source, and in total. */
  function pass(conn: Conn, tid: number, tunnel: Tunnel, frame: Buffer): void {
    const other = tunnel.a === conn ? tunnel.b : tunnel.a;
    if (other.ws.bufferedAmount > limits.maxBufferedBytes) { closeTunnel(tid, undefined, 'slow'); return; }
    for (const key of keysOf(conn)) {
      const before = day.get(key);
      if (day.add(key, frame.length) >= limits.tunnelBytesPerDay && before < limits.tunnelBytesPerDay) day.add('reached', 1);
    }
    const total = day.add('*', frame.length);
    if (tunnel.left !== undefined) {
      tunnel.left -= frame.length;
      if (tunnel.left < 0) { closeTunnel(tid, undefined, tunnelsOn ? 'quota' : 'off'); return; }
    } else if (spent()) { // the total of the day: every full tunnel of the sender closes
      const today = new Date(now()).toISOString().slice(0, 10);
      if (spentLogged !== today) { spentLogged = today; log('tunnel budget of the day used up', { bytes: total }); }
      for (const open of [...conn.tunnels]) if (tunnels.get(open)?.left === undefined) closeTunnel(open, undefined, 'quota');
      return;
    }
    other.ws.send(frame, () => drained(other));
    if (!conn.stalled && other.ws.bufferedAmount > limits.lowBufferedBytes) {
      // The receiver lags: stop reading from this sender until it caught up (or give up on this tunnel).
      const timer = setTimeout(() => { if (conn.stalled?.timer === timer) { closeTunnel(tid, undefined, 'slow'); unstall(conn); } }, limits.stallMs);
      timer.unref?.();
      conn.stalled = { on: other, tid, timer };
      other.waiters.add(conn);
      flow(conn);
    }
  }

  /** The slow lane: the frame waits here for its turn, behind those of its tunnel that came before it. */
  function hold(conn: Conn, tid: number, frame: Buffer): void {
    const kept = Buffer.allocUnsafeSlow(frame.length); // a copy: the frame may be a small piece of a large read buffer
    frame.copy(kept);
    const frames = conn.held.get(tid);
    if (frames) frames.push(kept); else conn.held.set(tid, [kept]);
    conn.heldBytes += kept.length + FRAME_COST;
    heldBytes += kept.length + FRAME_COST;
    holding.add(conn);
    while (oneTurn(conn)) { /* as long as it is its turn */ }
    fill(conn);
    if (holding.size && !turning) { turning = setInterval(turns, TURNS_MS); turning.unref?.(); }
  }

  /** Takes the first waiting frame of a tunnel out; what is left of that tunnel goes to the end of the line. */
  function unhold(conn: Conn, tid: number): Buffer {
    const frames = conn.held.get(tid)!;
    const frame = frames.shift()!;
    conn.held.delete(tid);
    if (frames.length) conn.held.set(tid, frames);
    conn.heldBytes -= frame.length + FRAME_COST;
    heldBytes -= frame.length + FRAME_COST;
    holding.delete(conn);
    if (conn.held.size) holding.add(conn);
    fill(conn);
    return frame;
  }

  /** Stops reading from a device while its part of the memory is full, and goes on as soon as it is not. */
  function fill(conn: Conn): void {
    const most = Math.max((limits.slowHeldBytes - heldBytes) * HELD_OF_FREE, limits.slowHeldBytes * HELD_AT_LEAST);
    if ((conn.heldBytes >= most) === conn.full) return;
    conn.full = !conn.full;
    flow(conn);
  }

  /** Passes one waiting frame of a device on if it may go now: a small one first, else the tunnels one after the other. */
  function oneTurn(conn: Conn): boolean {
    if (conn.stalled || !conn.held.size) return false;
    const member = slowed(conn); // none any more: a new day began, and all that waits goes
    const heads = [...conn.held].map(([tid, frames]) => ({ tid, size: frames[0].length }));
    const head = heads.find((each) => member && lane.early(member, each.size)) ?? heads[0];
    if (member && !lane.ready(member, head.size)) return false;
    const tunnel = tunnels.get(head.tid)!;
    const frame = unhold(conn, head.tid);
    if (member) { lane.spend(member, frame.length); day.add('slow', frame.length); }
    pass(conn, head.tid, tunnel, frame);
    if (tunnel.closing && !conn.held.has(head.tid)) closeTunnel(head.tid, tunnel.a === conn ? tunnel.b : tunnel.a);
    return true;
  }

  /** One frame of every device whose turn it is, and round again until nobody may send. */
  function turns(): void {
    for (let went = true; went;) {
      went = false;
      for (const conn of [...holding]) if (oneTurn(conn)) went = true;
    }
    looks++;
    for (const conn of [...holding]) {
      fill(conn);
      // Its pings may wait unread. This keeps an app from taking the connection for dead: a PC waits 5 s for a pong, a phone 2 s for
      // any frame (and an iPhone does not see a pong it did not ask for, so the beat goes with it).
      if (looks % SIGN_EVERY === 0) { try { conn.ws.pong(); } catch { /* closing */ } send(conn, { t: BEAT }); }
    }
    if (!holding.size) { clearInterval(turning); turning = undefined; }
  }

  function drop(conn: Conn): void {
    if (!conns.delete(conn)) return;
    clearTimeout(conn.helloTimer);
    unstall(conn);
    for (const sender of [...conn.waiters]) unstall(sender);
    const left = (perIp.get(conn.source) ?? 1) - 1;
    if (left > 0) perIp.set(conn.source, left); else perIp.delete(conn.source);
    for (const tid of [...conn.tunnels]) {
      const tunnel = tunnels.get(tid);
      closeTunnel(tid, tunnel ? (tunnel.a === conn ? tunnel.b : tunnel.a) : undefined);
    }
    for (const [rid, pending] of pairs) {
      if (pending.from !== conn && pending.to !== conn) continue;
      clearTimeout(pending.timer);
      pairs.delete(rid);
      if (pending.to === conn) fail(pending.from, 'unavailable', pending.ref);
    }
    asks.drop(conn);
    if (!conn.fp || byFp.get(conn.fp) !== conn) return;
    byFp.delete(conn.fp);
    conn.findable = false;
    index(conn);
    for (const other of conn.seen) { other.seen.delete(conn); presence(other, conn, false); }
    conn.seen.clear();
    const company = conn.member?.company;
    if (company) { const set = byCompany.get(company); set?.delete(conn); if (set && !set.size) byCompany.delete(company); }
    if (company && conn.removed.size) refreshCompany(company); // a device only it named removed is seen again
  }

  const ipHeader = options.ipHeader?.toLowerCase() || 'x-forwarded-for';
  function clientIp(request: IncomingMessage): string {
    const forwarded = options.trustProxy ? String(request.headers[ipHeader] ?? '').split(',').map((part) => part.trim()).filter(Boolean).pop() : undefined;
    return (forwarded ?? request.socket.remoteAddress ?? 'unknown').slice(0, 64);
  }

  const server: Server | undefined = options.noServer ? undefined : createServer((request, response) => {
    if (request.url === '/healthz') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ ok: true, ...stats() }));
      return;
    }
    response.writeHead(404, { 'content-type': 'text/plain' });
    response.end('Autark meeting server');
  });
  const wss = new Server({ ...(server ? { server } : { noServer: true }), maxPayload: DATA_HEADER + MAX_DATA_PAYLOAD, perMessageDeflate: false });
  const handleUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer) => wss.handleUpgrade(request, socket, head, (ws) => wss.emit('connection', ws, request));

  wss.on('connection', (ws: WebSocket, request: IncomingMessage) => {
    // First, before any early return: a socket without an 'error' listener that sends a bad frame while it closes
    // ('busy') would end the whole process – and with it a host program this server is mounted in.
    ws.on('error', () => undefined);
    const ip = clientIp(request);
    const source = sourceOf(ip);
    if (conns.size >= limits.maxConnections || (perIp.get(source) ?? 0) >= limits.maxPerIp) { ws.close(1013, 'busy'); return; }
    const conn: Conn = {
      ws, page: request.headers.origin !== undefined, source, wide: wideOf(ip), ip, port: 0, challenge: newChallenge(), peers: new Set(), findable: false, ids: new Set(), codes: [], removed: new Set(), seen: new Set(), tunnels: new Set(), paused: false, held: new Map(), heldBytes: 0, full: false, waiters: new Set(), alive: true,
      control: new Bucket(limits.controlPerSecond, limits.controlPerSecond * 3, now),
      bytes: new Bucket(limits.bytesPerSecond, limits.bytesPerSecond * 8, now),
    };
    conns.add(conn);
    perIp.set(source, (perIp.get(source) ?? 0) + 1);
    conn.helloTimer = setTimeout(() => ws.close(4001, 'no hello'), limits.helloTimeoutMs);
    conn.helloTimer.unref?.();
    ws.on('message', (raw: Buffer, isBinary: boolean) => (isBinary ? data(conn, raw) : control(conn, raw)));
    ws.on('pong', () => { conn.alive = true; });
    ws.on('close', () => drop(conn));
    ws.on('error', () => drop(conn));
    send(conn, { t: 'challenge', v: PROTOCOL, n: conn.challenge, max: PROTOCOL_V2, ...(numbers ? { numbers: 1, ...(options.direct ? { companyNumbers: 1 } : {}) } : {}), ...(options.direct && options.rings ? { rings: 1 } : {}) }); // P5: a client of protocol 2 may say v 2
  });

  // Keepalive: one ping per interval; a connection that did not answer the last one is ended. A registered device also gets
  // the beat, which it echoes (a client from before only answers the ping – that keeps it here as before).
  const keepalive = setInterval(() => {
    numbers?.sweep();
    asks.sweep();
    for (const conn of conns) {
      if (!conn.alive && !unread(conn)) { conn.ws.terminate(); drop(conn); continue; }
      conn.alive = unread(conn); // what it answers while it is not read cannot be seen: it is judged from the next round on
      try { conn.ws.ping(); } catch { /* closing */ }
      if (conn.fp) send(conn, { t: BEAT });
    }
  }, limits.pingIntervalMs);
  keepalive.unref?.();

  function stats() {
    const slow = [...tunnels.values()].filter((tunnel) => tunnel.left === undefined && (slowed(tunnel.a) || slowed(tunnel.b))).length;
    return { connections: conns.size, devices: byFp.size, tunnels: tunnels.size, pairs: pairs.size, tunnelBytesToday: day.get('*'), slowTunnels: slow, slowBytesToday: day.get('slow'), slowHeldBytes: heldBytes, budgetsReachedToday: day.get('reached'), tunnelsOn, turnToday: logins.get('*'), turnOn: Boolean(options.turn), numbersOn: Boolean(numbers) };
  }

  const shut = () => new Promise<void>((done) => {
    clearInterval(keepalive);
    clearInterval(turning);
    for (const conn of [...conns]) { conn.ws.terminate(); drop(conn); }
    wss.close();
    if (!server) { done(); return; }
    server.close(() => done());
    server.closeAllConnections?.();
  });
  const close = async () => {
    await shut();
    if (!options.counts) await counts.close();
  };
  if (!server) return { port: 0, stats, handleUpgrade, close };
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, options.host ?? '0.0.0.0', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      log('meeting server listening', { port });
      resolve({ port, stats, handleUpgrade, close });
    });
  });
}

/** A peer listener port from a client frame (0 = none). */
function portOf(value: unknown): number {
  return Number.isInteger(value) && (value as number) > 0 && (value as number) < 65536 ? value as number : 0;
}

/** `http://<ip>:<port>` of a client as seen here (IPv6 in brackets, the IPv4-mapped prefix dropped). */
export function addressOf(ip: string, port: number): string {
  const plain = ip.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '').replace(/%.*$/, '');
  return `http://${plain.includes(':') ? `[${plain}]` : plain}:${port}`;
}

export { boxText, helloText, remoteIdOf, fingerprintOf };
