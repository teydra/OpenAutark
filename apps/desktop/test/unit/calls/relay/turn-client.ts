// A TURN client for the tests of the meeting relay: it logs in, asks, and keeps what comes back. It hands its packets to a
// Relay directly; the tests with real sockets have a client of their own.
// Owns: what a client writes. Never: an assertion.

import { randomBytes } from 'node:crypto';
import type { Client } from '../../../../src/runtime/calls/relay/allocations.ts';
import { ATTR, METHOD, addressBytes, build, errorOf, loginKey, parse, readAddress, text, writeAddress, type Address, type Attribute, type StunMessage } from '../../../../src/runtime/calls/relay/stun.ts';
import type { Relay } from '../../../../src/runtime/calls/relay/turn.ts';

export const TRANSPORT_UDP: Attribute = [ATTR.transport, Buffer.from([17, 0, 0, 0])];

/** Every byte of an address in text; ::ffff:c0a8:b201 stays the 16 bytes it is. */
export function peerAttribute(ip: string, port: number, id: Buffer): Attribute {
  return [ATTR.peer, writeAddress(addressBytes(ip), port, id)];
}

export class TurnClient implements Client {
  readonly key: string;
  readonly address: string;
  readonly port: number;
  readonly tcp: boolean;
  readonly got: Buffer[] = [];
  relayed?: Address;
  nonce = '';
  private readonly relay: Relay;
  private readonly user: string;
  private readonly secret: Buffer;

  constructor(relay: Relay, user: string, word: string, at: { address: string; port: number; tcp?: boolean }) {
    this.relay = relay;
    this.user = user;
    this.secret = loginKey(user, 'autark', word);
    this.address = at.address;
    this.port = at.port;
    this.tcp = at.tcp ?? false;
    this.key = `${this.tcp ? 'tcp' : 'udp'} ${at.address}|${at.port}`;
  }

  send(data: Buffer): void { this.got.push(Buffer.from(data)); }

  /** What came since the last look. */
  take(): Buffer[] { return this.got.splice(0); }

  raw(data: Buffer): boolean { return this.relay.packet(this, data); }

  /** One signed request and its answer; `make` gets the transaction, which an address in it is masked with. */
  ask(method: number, make: (id: Buffer) => Attribute[] = () => [], id = randomBytes(12)): StunMessage | undefined {
    this.take();
    this.raw(build('request', method, id, [...make(id), [ATTR.username, text(this.user)], [ATTR.realm, text('autark')], [ATTR.nonce, text(this.nonce)]], this.secret));
    const answer = this.take()[0];
    return answer && parse(answer);
  }

  /** The first request without a login, as browsers send it; keeps the nonce. */
  knock(): StunMessage | undefined {
    this.take();
    this.raw(build('request', METHOD.allocate, randomBytes(12), [TRANSPORT_UDP]));
    const answer = this.take()[0];
    const message = answer && parse(answer);
    if (message) this.nonce = message.attrs.get(ATTR.nonce)?.toString('latin1') ?? '';
    return message;
  }

  /** Logs in; the error's number, or 0. */
  allocate(id = randomBytes(12)): number {
    if (!this.nonce) this.knock();
    const answer = this.ask(METHOD.allocate, () => [TRANSPORT_UDP], id);
    if (!answer) return -1;
    const relayed = answer.attrs.get(ATTR.relayed);
    if (relayed) this.relayed = readAddress(relayed, answer.id);
    return errorOf(answer);
  }

  refresh(seconds?: number): number {
    const life = Buffer.alloc(4);
    life.writeUInt32BE(seconds ?? 600);
    return codeOf(this.ask(METHOD.refresh, () => [[ATTR.lifetime, life]]));
  }

  permit(...ips: string[]): number { return codeOf(this.ask(METHOD.permission, (id) => ips.map((ip) => peerAttribute(ip, 0, id)))); }

  bind(number: number, ip: string, port: number): number {
    const channel = Buffer.alloc(4);
    channel.writeUInt16BE(number);
    return codeOf(this.ask(METHOD.channel, (id) => [[ATTR.channel, channel], peerAttribute(ip, port, id)]));
  }

  /** A Send indication: needs a permission, gets no answer. */
  indicate(ip: string, port: number, data: Buffer): void {
    const id = randomBytes(12);
    this.raw(build('indication', METHOD.send, id, [peerAttribute(ip, port, id), [ATTR.data, data]]));
  }

  channel(number: number, data: Buffer): boolean {
    const head = Buffer.alloc(4);
    head.writeUInt16BE(number, 0);
    head.writeUInt16BE(data.length, 2);
    return this.raw(Buffer.concat([head, data]));
  }
}

/** 0 for a success, the number of an error, -1 for silence. */
export const codeOf = (answer: StunMessage | undefined): number => (answer ? errorOf(answer) : -1);

/** What a Data indication or a channel packet carries, and from whom. */
export function carried(packet: Buffer): { data: string; from: string } {
  if (packet[0] >> 6 === 1) return { data: packet.subarray(4, 4 + packet.readUInt16BE(2)).toString(), from: `#${packet.readUInt16BE(0).toString(16)}` };
  const message = parse(packet)!;
  return { data: message.attrs.get(ATTR.data)!.toString(), from: `${message.peers[0].ip}:${message.peers[0].port}` };
}
