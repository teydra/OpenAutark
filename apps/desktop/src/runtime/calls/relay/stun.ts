// STUN messages (RFC 8489) with TURN's attributes (RFC 8656), as the meeting relay on a company PC reads and writes them.
// Whatever a stranger sends ends here first: `parse` looks at lengths before it reads, copies nothing, and gives undefined
// for everything that is no well-formed message; it never throws.
// Owns: the bytes of a message, its integrity check, addresses in it. Never: a socket, a login, or who may reach whom.

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const MAGIC = 0x2112a442;
const MAGIC_BYTES = Buffer.from([0x21, 0x12, 0xa4, 0x42]);
export const HEADER = 20;
/** More attributes than any client sends; a message with more is refused as a whole. */
const MAX_ATTRIBUTES = 24;
const MAX_PEERS = 8;

export const METHOD = { binding: 1, allocate: 3, refresh: 4, send: 6, data: 7, permission: 8, channel: 9 } as const;
export type Kind = 'request' | 'indication' | 'success' | 'error';
const KINDS: Record<Kind, number> = { request: 0x000, indication: 0x010, success: 0x100, error: 0x110 };

export const ATTR = {
  username: 0x0006, integrity: 0x0008, error: 0x0009, unknown: 0x000a, channel: 0x000c, lifetime: 0x000d, peer: 0x0012, data: 0x0013,
  realm: 0x0014, nonce: 0x0015, relayed: 0x0016, family: 0x0017, transport: 0x0019, mapped: 0x0020, fingerprint: 0x8028,
} as const;
/** What this relay understands of the attributes a client must not be left alone with (type below 0x8000). */
const KNOWN = new Set<number>(Object.values(ATTR));

/** An address in a message. `ip` is dotted for IPv4; IPv6 stays in hex groups, only to be shown or refused. */
export interface Address { family: 4 | 6; ip: string; port: number }

export interface StunMessage {
  kind: Kind;
  method: number;
  /** The transaction's 12 bytes. */
  id: Buffer;
  /** The first attribute of each type. */
  attrs: ReadonlyMap<number, Buffer>;
  peers: readonly Address[];
  /** Types a client requires that this relay does not know (420). */
  unknown: readonly number[];
  /** Where MESSAGE-INTEGRITY begins; 0 without one. */
  integrityAt: number;
}

/** A whole message, or undefined. `data` holds exactly one. */
export function parse(data: Buffer): StunMessage | undefined {
  if (data.length < HEADER || data[0] > 0x3f || data.readUInt32BE(4) !== MAGIC) return undefined;
  const length = data.readUInt16BE(2);
  if (length % 4 !== 0 || length + HEADER !== data.length) return undefined;
  const type = data.readUInt16BE(0);
  const bits = type & 0x110;
  const kind = (Object.keys(KINDS) as Kind[]).find((name) => KINDS[name] === bits)!;
  const id = data.subarray(8, HEADER);
  const attrs = new Map<number, Buffer>();
  const peers: Address[] = [];
  const unknown: number[] = [];
  let integrityAt = 0;
  let count = 0;
  for (let at = HEADER; at < data.length;) {
    if (++count > MAX_ATTRIBUTES || at + 4 > data.length) return undefined;
    const name = data.readUInt16BE(at);
    const size = data.readUInt16BE(at + 2);
    const end = at + 4 + size;
    if (end > data.length) return undefined;
    if (!integrityAt) { // what follows the integrity is not covered by it, so it does not count
      const value = data.subarray(at + 4, end);
      if (name === ATTR.integrity) { if (size !== 20) return undefined; integrityAt = at; }
      if (name === ATTR.peer) {
        const peer = readAddress(value, id);
        if (!peer || peers.length >= MAX_PEERS) return undefined;
        peers.push(peer);
      } else if (!attrs.has(name)) attrs.set(name, value);
      if (name < 0x8000 && !KNOWN.has(name) && !unknown.includes(name)) unknown.push(name);
    }
    at = end + ((4 - (size % 4)) % 4);
  }
  return { kind, method: (type & 0x000f) | ((type & 0x00e0) >> 1) | ((type & 0x3e00) >> 2), id, attrs, peers, unknown, integrityAt };
}

/** The key of a long-term login (RFC 8489, 9.2.2): what browsers use. */
export const loginKey = (name: string, realm: string, word: string): Buffer => createHash('md5').update(`${name}:${realm}:${word}`).digest();

const integrityOf = (data: Buffer, at: number, key: Buffer): Buffer => {
  const head = Buffer.from(data.subarray(0, 4)); // the length counts up to the end of the integrity, whatever follows it
  head.writeUInt16BE(at - HEADER + 24, 2);
  return createHmac('sha1', key).update(head).update(data.subarray(4, at)).digest();
};

/** The message was written by somebody who has `key`. */
export function verified(data: Buffer, message: StunMessage, key: Buffer): boolean {
  if (!message.integrityAt) return false;
  return timingSafeEqual(integrityOf(data, message.integrityAt, key), data.subarray(message.integrityAt + 4, message.integrityAt + 24));
}

export type Attribute = readonly [type: number, value: Buffer];

/** One message; with `key` it carries its integrity. */
export function build(kind: Kind, method: number, id: Buffer, attributes: readonly Attribute[], key?: Buffer): Buffer {
  const size = attributes.reduce((sum, [, value]) => sum + 4 + ((value.length + 3) & ~3), 0) + (key ? 24 : 0);
  const out = Buffer.alloc(HEADER + size);
  out.writeUInt16BE(KINDS[kind] | (method & 0x000f), 0); // every method here is below 16
  out.writeUInt16BE(size, 2);
  MAGIC_BYTES.copy(out, 4);
  id.copy(out, 8);
  let at = HEADER;
  for (const [type, value] of attributes) {
    out.writeUInt16BE(type, at);
    out.writeUInt16BE(value.length, at + 2);
    value.copy(out, at + 4);
    at += 4 + ((value.length + 3) & ~3);
  }
  if (key) {
    out.writeUInt16BE(ATTR.integrity, at);
    out.writeUInt16BE(20, at + 2);
    integrityOf(out, at, key).copy(out, at + 4);
  }
  return out;
}

const mask = (id: Buffer): Buffer => Buffer.concat([MAGIC_BYTES, id]);

/** An XOR-…-ADDRESS value, or undefined when it is none. */
export function readAddress(value: Buffer, id: Buffer): Address | undefined {
  const family = value.length === 8 && value[1] === 1 ? 4 : value.length === 20 && value[1] === 2 ? 6 : undefined;
  if (!family) return undefined;
  const key = mask(id);
  const port = value.readUInt16BE(2) ^ (MAGIC >>> 16);
  const bytes = value.subarray(4).map((byte, index) => byte ^ key[index]);
  if (family === 4) return { family, ip: bytes.join('.'), port };
  return { family, ip: Array.from({ length: 8 }, (_, index) => ((bytes[index * 2] << 8) | bytes[index * 2 + 1]).toString(16)).join(':'), port };
}

/** An XOR-…-ADDRESS value; `bytes` are the address's 4 or 16. */
export function writeAddress(bytes: Buffer, port: number, id: Buffer): Buffer {
  const key = mask(id);
  const out = Buffer.alloc(4 + bytes.length);
  out[1] = bytes.length === 4 ? 1 : 2;
  out.writeUInt16BE(port ^ (MAGIC >>> 16), 2);
  bytes.forEach((byte, index) => { out[4 + index] = byte ^ key[index]; });
  return out;
}

/** The bytes of an address in text: dotted IPv4 (also inside ::ffff:), or IPv6 with its zeros left out; a %scope is dropped. */
export function addressBytes(ip: string): Buffer {
  const text = ip.split('%')[0];
  const dotted = /(?:^|:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (dotted) return Buffer.from(dotted.slice(1, 5).map(Number));
  const [head, tail] = text.split('::');
  const groups = (part: string | undefined): string[] => (part ? part.split(':') : []);
  const after = groups(tail);
  const before = groups(head);
  const all = [...before, ...Array<string>(Math.max(0, 8 - before.length - after.length)).fill('0'), ...after];
  const out = Buffer.alloc(16);
  all.slice(0, 8).forEach((group, index) => out.writeUInt16BE(parseInt(group, 16) & 0xffff, index * 2));
  return out;
}

export const text = (value: string): Buffer => Buffer.from(value, 'utf8');
export function number32(value: number): Buffer { const out = Buffer.alloc(4); out.writeUInt32BE(value); return out; }
/** ERROR-CODE without a reason phrase: an answer to a stranger stays small. */
export const errorCode = (code: number): Buffer => Buffer.from([0, 0, Math.floor(code / 100), code % 100]);
export function errorOf(message: StunMessage): number { const value = message.attrs.get(ATTR.error); return value && value.length >= 4 ? value[2] * 100 + value[3] : 0; }
export function unknownTypes(types: readonly number[]): Buffer { const out = Buffer.alloc(types.length * 2); types.forEach((type, index) => out.writeUInt16BE(type, index * 2)); return out; }
