// Byte helpers for code that runs in Node and in the browser alike (identity-sync P3, 30.11.2026: moved from
// ui/hosted/bytes.ts for the link core shared/link/): base64url without padding, standard base64, hex, UTF-8, latin1,
// joining, fresh random bytes, a constant-time compare and big-endian integers – what Buffer does for the runtime, on
// plain Uint8Arrays. TextEncoder/TextDecoder and crypto.getRandomValues come from globalThis (shared code has no DOM or
// Node typings); base64 is written out here, so nothing depends on btoa/atob.
// Owns: these conversions. Never: keys, sockets or storage.

/** Bytes backed by a plain ArrayBuffer (what WebCrypto takes). */
export type Bytes = Uint8Array<ArrayBuffer>;

interface TextCodecs {
  TextEncoder: new () => { encode(text: string): Uint8Array };
  TextDecoder: new () => { decode(bytes: Uint8Array): string };
  crypto: { getRandomValues(array: Uint8Array): Uint8Array };
}
const scope = globalThis as unknown as TextCodecs;
const encoder = new scope.TextEncoder();
const decoder = new scope.TextDecoder();

/** A copy that owns its own ArrayBuffer. */
export const own = (bytes: Uint8Array): Bytes => new Uint8Array(bytes);

export const utf8 = (text: string): Bytes => own(encoder.encode(text));

export const fromUtf8 = (bytes: Uint8Array): string => decoder.decode(bytes);

/** Bytes as latin1 text (an HTTP head). */
export function latin1(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return out;
}

export function fromLatin1(text: string): Bytes {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff;
  return out;
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const INDEX = new Map([...ALPHABET].map((c, i) => [c, i]));

/** Standard base64 with padding (the PC's stream bytes, HTTP headers). */
export function b64std(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += ALPHABET[(n >> 18) & 63] + ALPHABET[(n >> 12) & 63] + (i + 1 < bytes.length ? ALPHABET[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? ALPHABET[n & 63] : '=');
  }
  return out;
}

/** Standard base64 (padding optional); throws on characters outside the alphabet or a length no base64 has. */
export function fromB64std(text: string): Bytes {
  const clean = text.replace(/=+$/, '');
  if (clean.length % 4 === 1) throw new Error('Not base64.');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0;
  let value = 0;
  let at = 0;
  for (const c of clean) {
    const digit = INDEX.get(c);
    if (digit === undefined) throw new Error('Not base64.');
    value = (value << 6) | digit;
    bits += 6;
    if (bits >= 8) { bits -= 8; out[at++] = (value >> bits) & 0xff; }
  }
  return out;
}

export const b64url = (bytes: Uint8Array): string => b64std(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** base64url (padding tolerated); throws on characters outside the alphabet. */
export function fromB64url(text: string): Bytes {
  const clean = text.replace(/=+$/, '');
  if (!/^[A-Za-z0-9_-]*$/.test(clean)) throw new Error('Not base64url.');
  return fromB64std(clean.replace(/-/g, '+').replace(/_/g, '/'));
}

export const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

export function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

export function random(length: number): Bytes {
  const out = new Uint8Array(length);
  scope.crypto.getRandomValues(out);
  return out;
}

/** Equal length and content, without an early exit. */
export function same(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/** Big-endian u32 at `at`. */
export const readU32 = (bytes: Uint8Array, at = 0): number => ((bytes[at] << 24) >>> 0) + (bytes[at + 1] << 16) + (bytes[at + 2] << 8) + bytes[at + 3];

export function writeU32(bytes: Uint8Array, value: number, at = 0): void {
  bytes[at] = (value >>> 24) & 0xff; bytes[at + 1] = (value >>> 16) & 0xff; bytes[at + 2] = (value >>> 8) & 0xff; bytes[at + 3] = value & 0xff;
}

/** Big-endian u64 (a counter) as 8 bytes. */
export function u64(value: bigint): Bytes {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, value);
  return out;
}

export const readU64 = (bytes: Uint8Array, at = 0): bigint => new DataView(bytes.buffer, bytes.byteOffset + at, 8).getBigUint64(0);

/** A stream's reader, typed structurally (shared code has no DOM typings). */
export interface ByteReader { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(): Promise<unknown> }

/** Reads a body up to `max` bytes. A longer one is cancelled there: `over`, with its first `max` bytes. A failed read throws. */
export async function readUpTo(reader: ByteReader, max: number): Promise<{ bytes: Bytes; over: boolean }> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done || !value) return { bytes: concat(...chunks), over: false };
    size += value.byteLength;
    if (size > max) {
      chunks.push(value.subarray(0, value.byteLength - (size - max)));
      await reader.cancel().catch(() => undefined);
      return { bytes: concat(...chunks), over: true };
    }
    chunks.push(value);
  }
}
