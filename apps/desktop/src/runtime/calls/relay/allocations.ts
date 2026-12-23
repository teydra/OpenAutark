// Who is at the meeting relay, and who reaches whom – the one rule that keeps a relay in somebody's PC from being a way
// into their network: **a packet goes from one allocation to another allocation of the same meeting, inside this process,
// and nowhere else.**
//
// An ordinary TURN server opens a socket per allocation and sends to any address a client names; it then needs lists of
// forbidden networks, and each address form a list forgets is a hole. This one has no such socket. The "relayed address" it
// gives a client is a name out of the ranges set aside for documentation (RFC 5737), which no network routes: it is looked
// up here and never sent to. So 192.168.178.1, the PC itself, the router's outside address, an IPv6 form of any of them or
// a server on the internet are all the same to it: no allocation has that name, 403. Everybody in a meeting has a login
// here, so both sides of a connection have such a name and the pair relay–relay always exists; it carries the same traffic
// as the pair with one side relayed (each packet once in, once out). The client's address is the only one this PC sends to,
// and only after a login from there (sockets.ts, turn.ts).
// Owns: logins of meetings, allocations, their names, peers and channels, and `reach`. Never: a socket, a message's bytes.

import { randomInt } from 'node:crypto';

/** Where a login's packets come from and go back to: a UDP address or one TCP line (sockets.ts). */
export interface Client {
  readonly key: string;
  readonly address: string;
  readonly port: number;
  readonly tcp: boolean;
  send(data: Buffer): void;
}

export interface Meeting { readonly name: string; readonly logins: Map<string, Login>; readonly allocations: Set<Allocation> }
export interface Login { readonly name: string; readonly word: string; readonly key: Buffer; readonly meeting: Meeting; readonly allocations: Set<Allocation> }
/** A peer with a number of its own, so that a packet to it carries 4 bytes more and not 36. */
export interface Channel { readonly number: number; readonly peer: string; until: number }

export interface Allocation {
  readonly client: Client;
  readonly login: Login;
  /** The transaction that made it: the same request again gets the same answer. */
  readonly made: string;
  readonly ip: string;
  readonly port: number;
  readonly bytes: Buffer;
  /** `ip:port`, as channels and the book name it. */
  readonly name: string;
  until: number;
  /** Addresses this client takes packets from, each with its end. */
  readonly peers: Map<string, number>;
  readonly channels: Map<number, Channel>;
  readonly channelOf: Map<string, Channel>;
}

/** 192.0.2.0/24, 198.51.100.0/24 and 203.0.113.0/24: documentation only, routed nowhere. */
const NAMES: ReadonlyArray<readonly [number, number, number]> = [[192, 0, 2], [198, 51, 100], [203, 0, 113]];

export class Book {
  private readonly byClient = new Map<string, Allocation>();
  private readonly byName = new Map<string, Allocation>();

  get size(): number { return this.byClient.size; }
  of(client: Client): Allocation | undefined { return this.byClient.get(client.key); }
  all(): IterableIterator<Allocation> { return this.byClient.values(); }

  add(client: Client, login: Login, made: string, until: number): Allocation {
    let bytes: Buffer;
    let port: number;
    let name: string;
    do {
      bytes = Buffer.from([...NAMES[randomInt(NAMES.length)], randomInt(1, 255)]);
      port = randomInt(1024, 65536);
      name = `${bytes.join('.')}:${port}`;
    } while (this.byName.has(name));
    const allocation: Allocation = { client, login, made, ip: bytes.join('.'), port, bytes, name, until, peers: new Map(), channels: new Map(), channelOf: new Map() };
    this.byClient.set(client.key, allocation);
    this.byName.set(name, allocation);
    login.allocations.add(allocation);
    login.meeting.allocations.add(allocation);
    return allocation;
  }

  drop(allocation: Allocation): void {
    if (this.byClient.get(allocation.client.key) === allocation) this.byClient.delete(allocation.client.key);
    this.byName.delete(allocation.name);
    allocation.login.allocations.delete(allocation);
    allocation.login.meeting.allocations.delete(allocation);
  }

  /** The rule: whom `from` reaches under `name` – an allocation of its own meeting that is not itself. Asked for every packet. */
  reach(from: Allocation, name: string): Allocation | undefined {
    const to = this.byName.get(name);
    return to && to !== from && to.login.meeting === from.login.meeting ? to : undefined;
  }

  /** The same rule for an address without its port, which is what a permission names (RFC 8656, 9). */
  reaches(from: Allocation, ip: string): boolean {
    for (const to of from.login.meeting.allocations) if (to !== from && to.ip === ip) return true;
    return false;
  }
}

/** Forgets a client's peers and channels that ended; true when there is room for one more. */
export function roomFor(allocation: Allocation, max: number, now: number): boolean {
  if (allocation.peers.size < max && allocation.channels.size < max) return true;
  for (const [ip, until] of allocation.peers) if (until <= now) allocation.peers.delete(ip);
  for (const [number, channel] of allocation.channels) if (channel.until <= now) { allocation.channels.delete(number); allocation.channelOf.delete(channel.peer); }
  return allocation.peers.size < max && allocation.channels.size < max;
}
