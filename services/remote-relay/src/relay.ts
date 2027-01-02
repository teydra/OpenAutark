// Direct-only meeting server. Signed registration, mutual/company presence, ID discovery,
// number reservations and one WebRTC offer/answer per introduction. No application frames.
// A discovered device is not trusted: pairing and authentication belong on the direct link.
import { description } from './intro.ts';
import { appOf, createCounts, useOf, type Counts } from './counts.ts';
import { isRingEnv, isRingToken, type RingOutcome, type Rings } from './apns.ts';
import { createHmac, randomBytes, randomInt } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { Duplex } from 'node:stream';
import type { WebSocket, WebSocketServer } from 'ws';
import { Bucket, Recent, DEFAULT_LIMITS, KeyedBuckets, sourceOf, wideOf, type Limits } from './limits.ts';
import {
  BEAT, MAX_CONTROL_BYTES, MAX_REGISTRATION_BYTES, PROTOCOL, PROTOCOL_V2, b64url, boxText, chainCodes, fingerprintOf, helloText, isFingerprint, isRef, key32,
  newChallenge, parseControl, peerList, remoteIdOf, signed, type Frame, type Proven,
} from './protocol.ts';
import { membershipOf, removedOf, type Membership } from './company.ts';
import { createNumbers, isNewCompanyNumber, isPersonNumber, personOf, type NumberAnswer, type NumberStore, type PersonProof } from './numbers.ts';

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
  /** Where person and new company numbers are kept (number-store.ts numbersFromEnv); absent: this server gives out none. */
  numbers?: NumberStore;
  /** Rings locked iPhones through Apple (apns.ts ringsFromEnv); absent: this server says 'off'. Closed with the server. */
  rings?: Rings;
  /** Where uses are counted (counts.ts), when another server counts into the same; absent: its own, into `numbers` if it can. */
  counts?: Counts;
  /** Mounted on another HTTP server instead of listening: that server passes upgrades to `handleUpgrade`. */
  noServer?: boolean;
  log?: (message: string, data?: Record<string, number | string>) => void;
  now?: () => number;
  /** The `ws` server class (default: this package's dependency; tests elsewhere may pass their own copy). */
  WebSocketServer?: typeof WebSocketServer;
}

export interface Relay {
  /** The port it listens on (0 when mounted). */
  port: number;
  stats(): { connections: number; devices: number; introductions: number; silentEnded: number; directOnly: boolean; numbersOn: boolean; ringsOn?: boolean };
  /** Mounted (noServer): takes one WebSocket upgrade from the host server. */
  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void;
  close(): Promise<void>;
}

interface Conn {
  directOnly: boolean;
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
  /** Only after a matching company 'have', only while still a member of that company. */
  companyNumber?: string;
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
  listing: symbol;
  found: Map<string, { listing: symbol; until: number }>;
  pending: Set<number>;
  control: Bucket;
  alive: boolean;
  /** Beats it left unanswered; counted once it has echoed one (an app from before 30.11.2026 never does). */
  silent?: number;
  helloTimer?: ReturnType<typeof setTimeout>;
}

/** A device that echoes beats is ended when this many in a row stay without any frame of it (2 to 2.5 minutes at 30 s). */
const SILENT_BEATS = 4;

interface Pending { listing?: symbol; from: Conn; ref: number; to: Conn; timer: ReturnType<typeof setTimeout> }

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
  const pairs = new Map<number, Pending>();
  /** How many devices were ended because they stopped echoing. */
  let silentEnded = 0;
  const registrations = new KeyedBuckets(limits.registrationsPerMinute, now);
  const finds = new KeyedBuckets(limits.findsPerMinute, now);
  const pairsOut = new KeyedBuckets(limits.pairsPerMinute, now);
  const pairsIn = new KeyedBuckets(limits.pairsInPerMinute, now);
  const sent = new Recent(60_000, now);
  const rings = options.rings;
  const ringsOut = new KeyedBuckets(limits.ringsPerMinute, now);
  const rung = new Recent(60_000, now); // under a keyed hash of the token, for a minute
  const ringsGone = new Recent(60_000, now);
  const secret = randomBytes(32); // per process: tags cannot be linked across restarts
  const tagOf = (source: string) => createHmac('sha256', secret).update(source).digest('hex').slice(0, 16);
  /** Bucket keys of one connection: its device key and its client source. */
  const keysOf = (conn: Conn) => [`k:${conn.fp}`, `s:${conn.source}`];
  let nextPair = 1;

  const numbers = options.numbers && createNumbers({ store: options.numbers, limits, now, log });
  const counts = options.counts ?? createCounts({ store: options.numbers, log, now });

  const send = (conn: Conn, frame: Frame) => {
    // A client that never reads its replies must not fill memory.
    if (conn.ws.bufferedAmount > limits.maxBufferedBytes + 1024 * 1024) { conn.ws.terminate(); return; }
    try { conn.ws.send(JSON.stringify(frame)); } catch { /* closing */ }
  };
  const fail = (conn: Conn, code: string, ref?: number, wait?: number) => send(conn, { t: 'error', code, ...(ref !== undefined ? { ref } : {}), ...(wait !== undefined ? { wait } : {}) });
  const mutual = (a: Conn, b: Conn) => a !== b && Boolean(a.fp && b.fp) && a.peers.has(b.fp!) && b.peers.has(a.fp!);
  /** P5: a device of `company` names `fp` removed. */
  const removedIn = (company: string, fp: string) => [...(byCompany.get(company) ?? [])].some((other) => other.removed.has(fp));
  const sameCompany = (a: Conn, b: Conn) => Boolean(a.member && b.member && a.member.company === b.member.company && !removedIn(a.member.company, a.fp!) && !removedIn(a.member.company, b.fp!));
  /** Two devices that see each other: mutual pins, or (P5) one company and neither named removed there. */
  const visible = (a: Conn, b: Conn) => a !== b && Boolean(a.fp && b.fp) && (mutual(a, b) || sameCompany(a, b));
  const entry = (conn: Conn) => ({ fp: conn.fp, box: conn.box, boxSig: conn.boxSig, ...(conn.port ? { addrs: [addressOf(conn.ip, conn.port)] } : {}), ...(conn.member ? { pub: conn.pub, cert: conn.member.cert } : {}) });
  const presence = (to: Conn, about: Conn, online: boolean) => send(to, { t: 'presence', ...(online ? entry(about) : { fp: about.fp }), online });

  /** Presence between `a` and `b` follows `visible` (both hear a change; introductions end when they stop seeing each other). */
  function refreshPair(a: Conn, b: Conn): void {
    const is = visible(a, b);
    if (is === a.seen.has(b)) return;
    if (is) {
      a.seen.add(b); b.seen.add(a);
    } else {
      a.seen.delete(b); b.seen.delete(a);
      for (const id of a.pending) {
        const p = pairs.get(id)!;
        if (p.from === b || p.to === b) finish(id, p, 'unavailable');
      }
    }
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
    if (before !== member?.company) conn.companyNumber = undefined;
    conn.member = member;
    const changedRemoved = [...removed].join() !== [...conn.removed].join();
    conn.removed = removed;
    if (member) byCompany.set(member.company, (byCompany.get(member.company) ?? new Set<Conn>()).add(conn));
    if (before && before !== member?.company) {
      for (const other of [...conn.seen]) refreshPair(conn, other);
      refreshCompany(before);
    }
    if (changedRemoved || before !== member?.company) refreshCompany(member?.company);
  }

  /** The IDs a findable device is found under: a person's device their number alone; protocol 1 its Remote ID and chain codes; P5 a company device its Company ID and Personal IDs. */
  function index(conn: Conn): void {
    conn.listing = Symbol();
    for (const id of conn.pending) {
      const p = pairs.get(id)!;
      if (p.to === conn && p.listing) finish(id, p, 'unavailable');
    }
    for (const id of conn.ids) { const set = byRemoteId.get(id); set?.delete(conn); if (set && !set.size) { byRemoteId.delete(id); searchesOf.delete(id); } }
    const ids = conn.person ? [conn.person.number] : conn.member ? [conn.companyNumber ?? conn.member.companyId, ...conn.member.answers.keys()] : conn.fp ? [remoteIdOf(conn.fp), ...conn.codes.map((proven) => proven.code)] : [];
    conn.ids = new Set(conn.findable && conn.fp ? ids : []);
    for (const id of conn.ids) byRemoteId.set(id, (byRemoteId.get(id) ?? new Set<Conn>()).add(conn));
  }

  /** New pin list: presence changes (and introductions end) for every device whose visibility changed. */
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
    if ((frame.v !== PROTOCOL && frame.v !== PROTOCOL_V2) || !pub || !box || !peers || !signed(pub, helloText(conn.challenge), frame.sig) || !signed(pub, boxText(b64url(box)), frame.boxSig)) {
      fail(conn, 'bad_request');
      conn.ws.close(4000, 'bad hello');
      return;
    }
    clearTimeout(conn.helloTimer);
    const fp = fingerprintOf(pub);
    const old = byFp.get(fp);
    if (old) { old.ws.close(4009, 'replaced'); drop(old); }
    const member = frame.v === PROTOCOL_V2 ? membershipOf(frame, pub) : undefined; // P5: a device of a company
    Object.assign(conn, { app: appOf(frame.app), bare: Array.isArray(frame.users) && !frame.users.length, directOnly: frame.directOnly === true, fp, pub: b64url(pub), box: b64url(box), boxSig: frame.boxSig as string, findable: frame.findable === true, port: portOf(frame.port), peers, codes: member ? [] : chainCodes(frame, fp), member, removed: member ? removedOf(frame.removed) : new Set<string>() });
    byFp.set(fp, conn);
    if (member) byCompany.set(member.company, (byCompany.get(member.company) ?? new Set<Conn>()).add(conn));
    index(conn);
    const online = [...around(conn)].filter((other) => visible(conn, other));
    for (const other of online) { conn.seen.add(other); other.seen.add(conn); }
    send(conn, { t: 'ready', directOnly: true, fp, online: online.map(entry) });
    counts.add('sign-in', conn);
    for (const other of online) presence(other, conn, true);
    if (conn.removed.size) refreshCompany(member?.company); // its removed list may hide devices of its company from each other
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
    discovered(conn, named);
    send(conn, { t: 'found', ref, ...(named.length ? { root: named[0].person!.root } : {}), entries: named.map((other) => ({ pub: other.pub, box: other.box, boxSig: other.boxSig, links: other.person!.links })) });
    if (!conn.page) counts.add('typed-number', conn); // a page searches on its way to a meeting: it counts as guest
  }

  function find(conn: Conn, frame: Frame): void {
    if (!isRef(frame.ref)) return fail(conn, 'bad_request');
    if (typeof frame.id !== 'string' || !/^\d{9}$/.test(frame.id)) return fail(conn, 'bad_request', frame.ref);
    const id = frame.id;
    const company = isNewCompanyNumber(id);
    // A follow-up pairing step must reach the same PC even when the first four rotate.
    const fp = frame.fp;
    if (fp !== undefined && !isFingerprint(fp)) return fail(conn, 'bad_request', frame.ref);
    if (company) {
      if (frame.kind !== 'company' || Object.keys(frame).length !== (fp === undefined ? 4 : 5)) return fail(conn, 'bad_request', frame.ref);
      if (!numbers) return fail(conn, 'no_numbers', frame.ref);
      const held = numbers.search(conn.wide);
      if (held) return fail(conn, held.error, frame.ref, held.wait);
    } else {
      if (frame.kind !== undefined) return fail(conn, 'bad_request', frame.ref);
      if (numbers && isPersonNumber(id)) return findPerson(conn, frame.ref, id);
      if (!finds.takeAll(keysOf(conn))) return fail(conn, 'rate_limited', frame.ref);
    }
    // Only PCs that are online and findable are in byRemoteId, so every entry answers now. Shortest chain first (the company's
    // own PCs before members' PCs); PCs of the same depth take turns at the front, so no PC is first merely for having
    // connected first (0.3.20, "no PC outranks another"). The order never changes which PCs are listed within a depth.
    const online = [...(byRemoteId.get(id) ?? [])].filter((other) => other !== conn && listed(other)
      && (fp === undefined || other.fp === fp) && (!company || other.companyNumber === id && other.member)).sort((a, b) => depth(a, id) - depth(b, id));
    const turn = searchesOf.get(id) ?? 0;
    if (online.length && fp === undefined) searchesOf.set(id, (turn + 1) % 1_000_000);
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
    if (company && !found.length) numbers!.missed(conn.wide);
    discovered(conn, found);
    send(conn, { t: 'found', ref: frame.ref, ...(company ? { kind: 'company' } : {}), entries: found.map((other) => ({ pub: other.pub, box: other.box, boxSig: other.boxSig, ...proof(other, id) })) });
    if (!conn.page && fp === undefined) counts.add('typed-number', conn); // with `fp`: a later step of the same search
  }

  // A search grants one offer per named result, to that exact listing on that exact connection.
  // Never keep a reference to a socket after it is gone.
  function discovered(conn: Conn, named: Conn[]): void {
    for (const other of named) {
      conn.found.delete(other.fp!);
      conn.found.set(other.fp!, { listing: other.listing, until: now() + 60_000 });
      if (conn.found.size > 64) conn.found.delete(conn.found.keys().next().value!);
    }
  }

  function finish(rid: number, pending: Pending, code?: string): void {
    clearTimeout(pending.timer);
    pairs.delete(rid);
    pending.from.pending.delete(rid);
    pending.to.pending.delete(rid);
    if (code) fail(pending.from, code, pending.ref);
  }

  // The target receives a server reference. Only that same connection can answer,
  // once, while both endpoints are still eligible. No SDP is kept in the pending map.
  function intro(conn: Conn, frame: Frame): void {
    const { op, ref } = frame;
    if (!isRef(ref)) return fail(conn, 'bad_request');
    if (op === 'answer' || op === 'no') {
      const pending = pairs.get(ref);
      if (!pending || pending.to !== conn) return fail(conn, 'unavailable', ref);
      const sdp = op === 'answer' ? description(frame.sdp, op) : undefined;
      if (Object.keys(frame).length !== (op === 'no' ? 3 : 4) || (op === 'answer' && !sdp)) return fail(conn, 'bad_request', ref);
      const { from, listing } = pending;
      if (listing ? listing !== conn.listing || !listed(conn) || !listed(from) : !visible(from, conn)) return finish(ref, pending, 'unavailable');
      finish(ref, pending);
      return send(from, { t: 'intro', ref: pending.ref, from: conn.fp, pub: conn.pub, op, sdp });
    }
    if (op !== 'offer' || Object.keys(frame).length !== 5 || !isFingerprint(frame.to)) return fail(conn, 'bad_request', ref);
    const sdp = description(frame.sdp, op);
    if (!sdp) return fail(conn, 'bad_request', ref);
    if (!pairsOut.takeAll(keysOf(conn))) return fail(conn, 'rate_limited', ref);
    const to = byFp.get(frame.to);
    if (!to || to === conn) return fail(conn, 'unavailable', ref);
    const known = visible(conn, to);
    const grant = conn.found.get(frame.to);
    if (!known && (!grant || grant.until <= now() || grant.listing !== to.listing || !to.findable || !listed(to) || !listed(conn))) return fail(conn, 'unavailable', ref);
    // Only an eligible caller learns that the other device needs an update.
    if (!conn.directOnly || !to.directOnly) return fail(conn, 'update_required', ref);
    if (conn.pending.size >= limits.maxPendingPairs || to.pending.size >= limits.maxPendingPairs) return fail(conn, 'rate_limited', ref);
    for (const id of conn.pending) {
      const other = pairs.get(id)!;
      if (other.from === conn && (other.ref === ref || other.to === to)) return fail(conn, 'busy', ref);
    }
    if (!pairsIn.take(to.fp!)) return fail(conn, 'rate_limited', ref);
    if (to.person) {
      const wait = sent.wait(conn.wide, limits.asksPerMinute);
      if (wait) return fail(conn, 'blocked', ref, Math.ceil(wait / 1000));
      sent.add(conn.wide);
    }
    // Linked peers already have bounded RTC introductions. Only number lookups occupy joining places.
    if (to.person && !known) {
      const held = [...to.pending].map((id) => pairs.get(id)!).filter((p) => p.to === to && p.listing !== undefined);
      if (held.length >= limits.asksPerDevice) {
        send(to, { t: 'full' });
        return fail(conn, 'full', ref);
      }
      if (held.some((p) => p.from.wide === conn.wide)) return fail(conn, 'same_address', ref);
    }
    conn.found.delete(frame.to);
    while (pairs.has(nextPair)) nextPair = (nextPair + 1) % 2 ** 31;
    const rid = nextPair;
    nextPair = (rid + 1) % 2 ** 31;
    const timer = setTimeout(() => finish(rid, pending, 'timeout'), limits.pairTimeoutMs);
    timer.unref?.();
    const pending = { from: conn, ref, to, timer, listing: known ? undefined : to.listing };
    pairs.set(rid, pending);
    conn.pending.add(rid);
    to.pending.add(rid);
    send(to, { t: 'intro', ref: rid, from: conn.fp, pub: conn.pub, src: tagOf(to.person ? conn.wide : conn.source), op, sdp });
    counts.add(useOf(conn, to), conn);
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
      conn.person = person;
      conn.findable = !during.hide;
      index(conn);
    }
    answer(value);
  }

  // The company signs a reservation once. To use it a live device must separately prove
  // membership (hello/update), match the reservation and opt into discovery (findable).
  async function companyNumber(conn: Conn, frame: Frame): Promise<void> {
    const { ref, op } = frame;
    if (!isRef(ref)) return fail(conn, 'bad_request');
    if (!numbers) return fail(conn, 'no_numbers', ref);
    if (conn.person) return fail(conn, 'forbidden', ref);
    if (conn.numbering) return fail(conn, 'busy', ref, 1);
    const held = numbers.command(conn.wide);
    if (held) return fail(conn, held.error, ref, held.wait);
    const claim = frame.claim as { company?: unknown; number?: unknown; sig?: unknown } | undefined;
    if ((op !== 'take' && op !== 'have') || Object.keys(frame).length !== 4 || !claim || typeof claim.number !== 'string'
      || typeof claim.company !== 'string' || Object.keys(claim).length !== (op === 'take' ? 3 : 2)) return fail(conn, 'bad_request', ref);
    const member = conn.member;
    if ((member && member.company !== claim.company) || (op === 'have' && (!member || !listed(conn)))) return fail(conn, 'forbidden', ref);
    conn.numbering = { hide: false };
    const value = await numbers.company(op, claim, conn.wide);
    conn.numbering = undefined;
    if (!conns.has(conn)) return;
    if ('error' in value) return fail(conn, value.error, ref, 'wait' in value ? value.wait : undefined);
    if (op === 'have' && value.yes) {
      if (conn.member?.company !== claim.company || !listed(conn)) return fail(conn, 'forbidden', ref);
      if (conn.companyNumber !== claim.number) {
        conn.companyNumber = claim.number;
        index(conn);
      }
    }
    send(conn, { t: 'number', ref, yes: value.yes });
  }

  /** One ring for a locked iPhone. The token is used for this push and kept nowhere. */
  async function ring(conn: Conn, frame: Frame): Promise<void> {
    if (!isRef(frame.ref)) return fail(conn, 'bad_request');
    const ref = frame.ref;
    const answer = (outcome: RingOutcome | 'off') => send(conn, outcome === 'ok' ? { t: 'ring', ref, ok: true } : { t: 'ring', ref, ok: false, code: outcome });
    if (!rings) return answer('off');
    const { token, env } = frame;
    if (!isRingToken(token) || !isRingEnv(env)) return fail(conn, 'bad_request', ref);
    const tag = tagOf(token);
    const keys = keysOf(conn);
    if (rung.wait(tag, limits.ringsPerTokenPerMinute) || keys.some((key) => ringsGone.wait(key, limits.ringsGonePerMinute)) || !ringsOut.takeAll(keys)) return answer('busy');
    rung.add(tag);
    const outcome = await rings.send(token, env);
    if (outcome === 'gone') for (const key of keys) ringsGone.add(key);
    answer(outcome);
  }

  function control(conn: Conn, data: Buffer): void {
    if (!conns.has(conn)) return; // replaced or gone: what still comes until its socket is closed counts no more
    conn.alive = true;
    if (conn.silent !== undefined) conn.silent = 0;
    if (conn.fp && data.length < 32 && parseControl(data)?.t === BEAT) { conn.silent = 0; return; } // the echo of a beat: nothing to answer, and not counted in its rate
    if (!conn.control.take()) { fail(conn, 'rate_limited'); return; }
    const frame = parseControl(data);
    if (!frame && data.length > MAX_CONTROL_BYTES) { conn.ws.close(1009, 'too large'); return; }
    if (!frame) { fail(conn, 'bad_request'); return; }
    if (!conn.fp) {
      if (frame.t === 'hello') register(conn, frame);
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
        const moved = findable !== conn.findable || member?.company !== conn.member?.company || ids({ member, codes }) !== ids(conn);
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
      case 'open': case 'close': case 'turn': case 'pair': case 'pairReply':
      case 'ask': case 'say': case 'end':
        return fail(conn, 'direct_only', isRef(frame.ref) ? frame.ref : undefined);
      case 'intro': return intro(conn, frame);
      case 'find': return find(conn, frame);
      case 'company': return void companyNumber(conn, frame);
      case 'take': case 'have': return void number(conn, frame, frame.t);
      case 'ring': return void ring(conn, frame);
      default: return fail(conn, 'bad_request');
    }
  }

  function drop(conn: Conn): void {
    if (!conns.delete(conn)) return;
    clearTimeout(conn.helloTimer);
    const left = (perIp.get(conn.source) ?? 1) - 1;
    if (left > 0) perIp.set(conn.source, left); else perIp.delete(conn.source);
    for (const id of conn.pending) {
      const p = pairs.get(id)!;
      finish(id, p, p.to === conn ? 'unavailable' : undefined);
    }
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
  const wss = new Server({ ...(server ? { server } : { noServer: true }), maxPayload: MAX_REGISTRATION_BYTES, perMessageDeflate: false });
  const handleUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer) => wss.handleUpgrade(request, socket, head, (ws) => wss.emit('connection', ws, request));

  function connect(ws: WebSocket, ip: string, challenge: string, page: boolean): Conn | undefined {
    // First, before any early return: a socket without an 'error' listener that sends a bad frame while it closes
    // ('busy') would end the whole process – and with it a host program this server is mounted in.
    ws.on('error', () => undefined);
    const source = sourceOf(ip);
    if (conns.size >= limits.maxConnections || (perIp.get(source) ?? 0) >= limits.maxPerIp) { ws.close(1013, 'busy'); return undefined; }
    const conn: Conn = {
      ws, page, directOnly: false, source, wide: wideOf(ip), ip, port: 0, challenge, peers: new Set(), findable: false, ids: new Set(), codes: [], removed: new Set(), seen: new Set(), listing: Symbol(), pending: new Set(), found: new Map(), alive: true,
      control: new Bucket(limits.controlPerSecond, limits.controlPerSecond * 3, now),
    };
    conns.add(conn);
    perIp.set(source, (perIp.get(source) ?? 0) + 1);
    conn.helloTimer = setTimeout(() => ws.close(4001, 'no hello'), limits.helloTimeoutMs);
    conn.helloTimer.unref?.();
    ws.on('message', (raw: Buffer, isBinary: boolean) => (isBinary ? ws.close(1003, 'direct_only') : control(conn, raw)));
    ws.on('pong', () => { conn.alive = true; });
    ws.on('close', () => drop(conn));
    ws.on('error', () => drop(conn));
    return conn;
  }
  wss.on('connection', (ws: WebSocket, request: IncomingMessage) => {
    const conn = connect(ws, clientIp(request), newChallenge(), request.headers.origin !== undefined);
    if (conn) send(conn, { t: 'challenge', v: PROTOCOL, n: conn.challenge, max: PROTOCOL_V2, ...(numbers ? { numbers: 1, companyNumbers: 1 } : {}), ...(rings ? { rings: 1 } : {}) }); // P5: a client of protocol 2 may say v 2
  });

  // Keepalive: one ping per interval; a connection that did not answer the last one is ended. A registered device also gets
  // the beat, which it echoes (a client from before only answers the ping – that keeps it here as before). Behind a host
  // whose proxy answers pings itself (Render), a pong says nothing about the device: a frozen or sleeping one stayed
  // "online" for over 20 minutes (2.1.2027). So for a device that echoes, only its own frames count.
  const keepalive = setInterval(() => {
    numbers?.sweep();
    sent.sweep();
    rung.sweep();
    ringsGone.sweep();
    for (const conn of conns) {
      const silent = (conn.silent ?? 0) >= SILENT_BEATS;
      if (silent) silentEnded += 1;
      if (!conn.alive || silent) { conn.ws.terminate(); drop(conn); continue; }
      conn.alive = false;
      try { conn.ws.ping(); } catch { /* closing */ }
      if (conn.fp) send(conn, { t: BEAT });
      if (conn.silent !== undefined) conn.silent += 1;
    }
  }, limits.pingIntervalMs);
  keepalive.unref?.();

  function stats() {
    return { connections: conns.size, devices: byFp.size, introductions: pairs.size, silentEnded, directOnly: true, numbersOn: Boolean(numbers), ...(rings ? { ringsOn: true } : {}) };
  }

  const shut = () => new Promise<void>((done) => {
    clearInterval(keepalive);
    for (const conn of [...conns]) { conn.ws.terminate(); drop(conn); }
    wss.close();
    if (!server) { done(); return; }
    server.close(() => done());
    server.closeAllConnections?.();
  });
  const close = async () => {
    await shut();
    rings?.close();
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
