// The TURN server (RFC 8656) of the meeting relay on a company PC, without its sockets: packets in with who sent them,
// packets out to the same clients. Browsers use it like any other TURN server, over UDP or TCP.
//
// What a stranger gets who found the port: his own address back (a STUN binding, which browsers ask a TURN server too) or
// "log in first" (401) – 32 to 72 bytes, at most StrangerLimit a second, and no state is kept for him: the nonce is
// computed from his address and the time. Whoever has a login of a running meeting reaches the other logins of that meeting
// and nobody else (allocations.ts). A login ends when its meeting ends or its person is put out, with everything it opened.
// What passes is the browsers' own encrypted media; this file never looks into it.
// Owns: requests, answers, the way of a packet between two allocations. Never: sockets, timers, or an address that is no client's.

import { createHmac, randomBytes } from 'node:crypto';
import { Book, roomFor, type Allocation, type Client, type Login, type Meeting } from './allocations.ts';
import { Bucket, LIMITS, StrangerLimit, type Limits } from './limits.ts';
import { ATTR, METHOD, addressBytes, build, errorCode, loginKey, number32, parse, text, unknownTypes, verified, writeAddress, type Attribute, type StunMessage } from './stun.ts';

const REALM = 'autark';
const ALLOCATION_S = 600;
const PERMISSION_MS = 5 * 60_000;
const CHANNEL_MS = 10 * 60_000;
/** A nonce is good in the slot it was made and the next. */
const NONCE_SLOT_MS = 10 * 60_000;
const UDP = 17;
const FIRST_CHANNEL = 0x4000;
const LAST_CHANNEL = 0x7fff;

export interface Word { name: string; word: string }
export interface RelayUse { meetings: number; logins: number; allocations: number; packets: number; bytes: number; dropped: number }

export class Relay {
  private readonly book = new Book();
  private readonly meetings = new Map<string, Meeting>();
  private readonly logins = new Map<string, Login>();
  private readonly buckets = new Map<Login, { bytes: Bucket; packets: Bucket; requests: Bucket }>();
  private readonly limits: Limits;
  private readonly now: () => number;
  private readonly secret = randomBytes(32);
  private readonly strangers: StrangerLimit;
  private readonly total: { bytes: Bucket; packets: Bucket };
  private readonly used: (login: string, client: Client) => void;
  private indications = 0;
  private packets = 0;
  private bytes = 0;
  private dropped = 0;

  /** `used`: a login was used from this client for the first time on it. */
  constructor(input: { now?: () => number; limits?: Partial<Limits>; used?: (login: string, client: Client) => void } = {}) {
    this.now = input.now ?? Date.now;
    this.limits = { ...LIMITS, ...input.limits };
    this.used = input.used ?? (() => undefined);
    const now = this.now();
    this.strangers = new StrangerLimit(this.limits, now);
    this.total = { bytes: new Bucket(this.limits.totalBytes, this.limits.totalBytes / 4, now), packets: new Bucket(this.limits.totalPackets, this.limits.totalPackets / 4, now) };
  }

  /** The logins a meeting has from now on, all of them; one that is not named ends, and none ends the meeting. */
  hold(name: string, words: readonly Word[]): void {
    const meeting = this.meetings.get(name) ?? { name, logins: new Map<string, Login>(), allocations: new Set<Allocation>() };
    const wanted = new Set(words.map((entry) => entry.name));
    for (const login of [...meeting.logins.values()]) if (!wanted.has(login.name)) this.forget(login);
    for (const { name: user, word } of words) {
      if (this.logins.has(user)) continue; // a name is one login's for its whole life
      const login: Login = { name: user, word, key: loginKey(user, REALM, word), meeting, allocations: new Set() };
      const now = this.now();
      meeting.logins.set(user, login);
      this.logins.set(user, login);
      this.buckets.set(login, {
        bytes: new Bucket(this.limits.loginBytes, this.limits.loginBytes / 2, now),
        packets: new Bucket(this.limits.packetsPerLogin, this.limits.packetsPerLogin / 4, now),
        requests: new Bucket(this.limits.requestsPerLogin, this.limits.requestsPerLogin * 2, now),
      });
    }
    if (meeting.logins.size) this.meetings.set(name, meeting); else this.meetings.delete(name);
  }

  private forget(login: Login): void {
    for (const allocation of [...login.allocations]) this.book.drop(allocation);
    login.meeting.logins.delete(login.name);
    this.logins.delete(login.name);
    this.buckets.delete(login);
  }

  /** One whole packet. False: nothing a client of this relay sends (a TCP line is closed for it). Never throws. */
  packet(client: Client, data: Buffer): boolean {
    if (data.length < 4) return false;
    if (data[0] >> 6 === 1) return this.fromChannel(client, data);
    const message = parse(data);
    if (!message) return false;
    if (message.kind === 'indication' && message.method === METHOD.send) return this.fromIndication(client, message);
    if (message.kind !== 'request') return message.kind === 'indication'; // a keep-alive binding needs no answer
    if (message.method === METHOD.binding) {
      if (this.strangers.take(client.address, this.now())) client.send(build('success', METHOD.binding, message.id, [[ATTR.mapped, this.mapped(client, message.id)]]));
      return true;
    }
    this.request(client, data, message);
    return true;
  }

  /** The client's TCP line is closed. */
  gone(client: Client): void { const allocation = this.book.of(client); if (allocation?.client === client) this.book.drop(allocation); }
  /** The client has logged in here. */
  knows(client: Client): boolean { return this.book.of(client) !== undefined; }

  /** Ends what ran out; called every few seconds. */
  sweep(): void { const now = this.now(); for (const allocation of [...this.book.all()]) if (allocation.until <= now) this.book.drop(allocation); }

  use(): RelayUse {
    return { meetings: this.meetings.size, logins: this.logins.size, allocations: this.book.size, packets: this.packets, bytes: this.bytes, dropped: this.dropped };
  }

  // ---------------------------------------------------------------- requests

  private mapped(client: Client, id: Buffer): Buffer { return writeAddress(addressBytes(client.address), client.port, id); }

  private nonce(client: Client, slot: number): string {
    return createHmac('sha256', this.secret).update(`${slot} ${client.key}`).digest().subarray(0, 12).toString('base64url');
  }

  /** What somebody without a good login hears, if anything. `known`: the word was right and only the nonce old, so strangers do not take this answer away. */
  private challenge(client: Client, message: StunMessage, code: 400 | 401 | 438, known?: Login): void {
    const now = this.now();
    if (!(known ? this.buckets.get(known)!.requests.take(1, now) : this.strangers.take(client.address, now))) return;
    const ask: Attribute[] = code === 400 ? [] : [[ATTR.realm, text(REALM)], [ATTR.nonce, text(this.nonce(client, Math.floor(now / NONCE_SLOT_MS)))]];
    client.send(build('error', message.method, message.id, [[ATTR.error, errorCode(code)], ...ask]));
  }

  private request(client: Client, data: Buffer, message: StunMessage): void {
    const now = this.now();
    if (!message.integrityAt) return this.challenge(client, message, 401);
    const user = message.attrs.get(ATTR.username);
    const nonce = message.attrs.get(ATTR.nonce);
    if (!user || !nonce || !message.attrs.has(ATTR.realm) || user.length > 128 || nonce.length > 64) return this.challenge(client, message, 400);
    const slot = Math.floor(now / NONCE_SLOT_MS);
    const said = nonce.toString('latin1');
    const named = this.logins.get(user.toString('latin1'));
    const login = named && verified(data, message, named.key) ? named : undefined;
    if (said !== this.nonce(client, slot) && said !== this.nonce(client, slot - 1)) return this.challenge(client, message, 438, login);
    if (!login) return this.challenge(client, message, 401);
    if (!this.buckets.get(login)!.requests.take(1, now)) return;
    const fail = (code: number, more: Attribute[] = []) => client.send(build('error', message.method, message.id, [[ATTR.error, errorCode(code)], ...more], login.key));
    const good = (attributes: Attribute[]) => client.send(build('success', message.method, message.id, attributes, login.key));
    if (message.unknown.length) return fail(420, [[ATTR.unknown, unknownTypes(message.unknown)]]);
    const allocation = this.book.of(client);
    if (allocation && allocation.login !== login) return fail(441);
    if (message.method === METHOD.allocate) return this.allocate(client, message, login, allocation, fail, good);
    if (!allocation || allocation.until <= now) return fail(437);
    if (message.method === METHOD.refresh) {
      const wanted = secondsOf(message);
      if (wanted === 0) this.book.drop(allocation); else allocation.until = now + ALLOCATION_S * 1000;
      return good([[ATTR.lifetime, number32(wanted === 0 ? 0 : ALLOCATION_S)]]);
    }
    if (message.method === METHOD.permission) return this.permit(allocation, message, fail, good);
    if (message.method === METHOD.channel) return this.bind(allocation, message, fail, good);
    fail(400);
  }

  private allocate(client: Client, message: StunMessage, login: Login, before: Allocation | undefined, fail: (code: number) => void, good: (attributes: Attribute[]) => void): void {
    const made = message.id.toString('latin1');
    if (before && before.made !== made) return fail(437);
    if (!before) {
      const transport = message.attrs.get(ATTR.transport);
      if (!transport || transport.length !== 4) return fail(400);
      if (transport[0] !== UDP) return fail(442);
      const family = message.attrs.get(ATTR.family);
      if (family && family[0] !== 1) return fail(440); // the names here are IPv4 ones; the client itself may come over IPv6
      if (login.allocations.size >= this.limits.allocationsPerLogin) return fail(486);
      if (this.book.size >= this.limits.allocations) return fail(508);
      this.used(login.name, client);
    }
    const allocation = before ?? this.book.add(client, login, made, this.now() + ALLOCATION_S * 1000);
    good([[ATTR.relayed, writeAddress(allocation.bytes, allocation.port, message.id)], [ATTR.lifetime, number32(ALLOCATION_S)], [ATTR.mapped, this.mapped(client, message.id)]]);
  }

  private permit(allocation: Allocation, message: StunMessage, fail: (code: number) => void, good: (attributes: Attribute[]) => void): void {
    if (!message.peers.length) return fail(400);
    if (message.peers.some((peer) => peer.family !== 4)) return fail(443);
    if (!message.peers.every((peer) => this.book.reaches(allocation, peer.ip))) return fail(403);
    const now = this.now();
    for (const { ip } of message.peers) {
      if (!allocation.peers.has(ip) && !roomFor(allocation, this.limits.peersPerAllocation, now)) return fail(508);
      allocation.peers.set(ip, now + PERMISSION_MS);
    }
    good([]);
  }

  private bind(allocation: Allocation, message: StunMessage, fail: (code: number) => void, good: (attributes: Attribute[]) => void): void {
    const asked = message.attrs.get(ATTR.channel);
    const number = asked?.length === 4 ? asked.readUInt16BE(0) : 0;
    const peer = message.peers[0];
    if (number < FIRST_CHANNEL || number > LAST_CHANNEL || message.peers.length !== 1) return fail(400);
    if (peer.family !== 4) return fail(443);
    const name = `${peer.ip}:${peer.port}`;
    if (!this.book.reach(allocation, name)) return fail(403);
    const now = this.now();
    const known = allocation.channels.get(number);
    const other = allocation.channelOf.get(name);
    if ((known && known.peer !== name) || (other && other.number !== number)) return fail(400);
    if (!known && !roomFor(allocation, this.limits.peersPerAllocation, now)) return fail(508);
    const channel = known ?? { number, peer: name, until: 0 };
    channel.until = now + CHANNEL_MS;
    allocation.channels.set(number, channel);
    allocation.channelOf.set(name, channel);
    allocation.peers.set(peer.ip, now + PERMISSION_MS);
    good([]);
  }

  // ---------------------------------------------------------------- packets between two clients

  private fromChannel(client: Client, data: Buffer): boolean {
    const allocation = this.book.of(client);
    if (!allocation) return false;
    const size = data.readUInt16BE(2);
    const channel = allocation.channels.get(data.readUInt16BE(0));
    if (size + 4 > data.length) return false;
    if (channel && channel.until > this.now()) this.pass(allocation, channel.peer, data.subarray(4, 4 + size));
    return true;
  }

  private fromIndication(client: Client, message: StunMessage): boolean {
    const allocation = this.book.of(client);
    if (!allocation) return false;
    const peer = message.peers[0];
    const data = message.attrs.get(ATTR.data);
    if (peer?.family === 4 && message.peers.length === 1 && data && !message.unknown.length && (allocation.peers.get(peer.ip) ?? 0) > this.now()) this.pass(allocation, `${peer.ip}:${peer.port}`, data);
    return true;
  }

  /** Takes one packet of `size` from the login's limits and from everybody's, or from none: what one of them refuses costs the others nothing. */
  private room(login: Login, size: number, now: number): boolean {
    const own = this.buckets.get(login)!;
    if (!own.packets.has(1, now) || !own.bytes.has(size, now) || !this.total.packets.has(1, now) || !this.total.bytes.has(size, now)) return false;
    return own.packets.take(1, now) && own.bytes.take(size, now) && this.total.packets.take(1, now) && this.total.bytes.take(size, now);
  }

  /** The only place a client's bytes leave to somebody else: to an allocation of the same meeting that takes packets from him. */
  private pass(from: Allocation, name: string, data: Buffer): void {
    const now = this.now();
    const to = this.book.reach(from, name);
    if (!to || to.until <= now || from.until <= now || (to.peers.get(from.ip) ?? 0) <= now) return;
    if (!this.room(from.login, data.length, now)) { this.dropped++; return; }
    this.packets++;
    this.bytes += data.length;
    const channel = to.channelOf.get(from.name);
    if (channel && channel.until > now) {
      const out = Buffer.allocUnsafe(4 + (to.client.tcp ? (data.length + 3) & ~3 : data.length)); // on a TCP line a packet ends on a multiple of 4
      out.writeUInt16BE(channel.number, 0);
      out.writeUInt16BE(data.length, 2);
      data.copy(out, 4);
      out.fill(0, 4 + data.length);
      to.client.send(out);
      return;
    }
    const id = Buffer.alloc(12);
    id.writeUInt32BE(++this.indications >>> 0, 8);
    to.client.send(build('indication', METHOD.data, id, [[ATTR.peer, writeAddress(from.bytes, from.port, id)], [ATTR.data, data]]));
  }
}

const secondsOf = (message: StunMessage): number => { const value = message.attrs.get(ATTR.lifetime); return value?.length === 4 ? value.readUInt32BE(0) : ALLOCATION_S; };
