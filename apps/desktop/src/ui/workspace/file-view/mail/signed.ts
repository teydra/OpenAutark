// A company's mail app may wrap a whole mail into one sealed file, "smime.p7m" (24.12.2026): a signed one still holds its words in
// plain bytes, an encrypted one opens only with the recipient's own key. This reads just as much of the wrapping as it takes to
// tell the two apart and to get at the signed words. It does not check the signature, and the view says nothing about one.
// Owns: that. Never: decrypts, or claims that a signature is good.

import { joined } from './letters.ts';

interface Node { tag: number; start: number; end: number; next: number }
const DEPTH_MAX = 24;
const NODES_MAX = 200_000;

const SIGNED = '2a864886f70d010702'; // 1.2.840.113549.1.7.2
const LOCKED = new Set(['2a864886f70d010703', '2a864886f70d0109100117']); // …1.7.3 and …1.9.16.1.23

class Reader {
  private left = NODES_MAX;
  readonly bytes: Uint8Array;
  constructor(bytes: Uint8Array) { this.bytes = bytes; }

  /** The value at `at`: its tag and where its content lies. A length of 0x80 means "until two zero bytes". */
  node(at: number, limit: number, depth = 0): Node | null {
    const { bytes } = this;
    if (at + 2 > limit || depth > DEPTH_MAX || --this.left < 0) return null;
    const tag = bytes[at]!;
    let start = at + 1;
    if ((tag & 31) === 31) { while (start < limit && bytes[start]! > 127) start++; start++; }
    const first = bytes[start++] ?? 0;
    if (first === 128) {
      let inner = start;
      while (inner + 2 <= limit && (bytes[inner] !== 0 || bytes[inner + 1] !== 0)) {
        const child = this.node(inner, limit, depth + 1);
        if (!child) return { tag, start, end: limit, next: limit }; // broken off: what is there
        inner = child.next;
      }
      return { tag, start, end: Math.min(inner, limit), next: Math.min(inner + 2, limit) };
    }
    let length = first;
    if (first > 128) {
      if (first > 132) return null;
      length = 0;
      for (let i = 0; i < first - 128; i++) length = length * 256 + (bytes[start++] ?? 0);
    }
    const end = Math.min(start + length, limit);
    return { tag, start, end, next: end };
  }

  /** The bytes of a value that may be cut into pieces. */
  octets(node: Node, out: Uint8Array[], depth = 0): void {
    if (!(node.tag & 32)) { out.push(this.bytes.subarray(node.start, node.end)); return; }
    for (let at = node.start; at < node.end && depth < DEPTH_MAX;) {
      const child = this.node(at, node.end, depth);
      if (!child || child.next <= at) return;
      this.octets(child, out, depth + 1);
      at = child.next;
    }
  }
}

const hexOf = (bytes: Uint8Array): string => [...bytes.subarray(0, 40)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

/** What a sealed file holds: the signed mail inside it, 'locked' for an encrypted one, null for anything else. */
export function unsealed(bytes: Uint8Array): Uint8Array<ArrayBuffer> | 'locked' | null {
  const reader = new Reader(bytes);
  const whole = reader.node(0, bytes.length);
  const kind = whole?.tag === 0x30 ? reader.node(whole.start, whole.end) : null;
  if (!whole || kind?.tag !== 6) return null;
  const id = hexOf(bytes.subarray(kind.start, kind.end));
  if (LOCKED.has(id)) return 'locked';
  if (id !== SIGNED) return null;
  const held = reader.node(kind.next, whole.end);
  const signed = held && reader.node(held.start, held.end);
  if (signed?.tag !== 0x30) return null;
  // its version, the ways it was signed, then what was signed: a type and the bytes
  for (let at = signed.start; at < signed.end;) {
    const item = reader.node(at, signed.end);
    if (!item || item.next <= at) return null;
    if (item.tag === 0x30) {
      const type = reader.node(item.start, item.end);
      const box = type && reader.node(type.next, item.end);
      const value = box?.tag === 0xa0 ? reader.node(box.start, box.end) : null;
      if (!value) return null;
      const out: Uint8Array[] = [];
      reader.octets(value, out);
      return joined(out);
    }
    at = item.next;
  }
  return null;
}
