// These four readers all work in little-endian byte offsets. Check each range in the part where it belongs,
// not just against the whole file: a short record must never borrow a missing value from the next.
// Owns: bounded reads, letters and the common failures. Never: decides what a record means.

import { CannotShow } from '../view-file.ts';

export type Bytes = Uint8Array<ArrayBuffer>;
export function bad(): never { throw new CannotShow('The file is damaged.'); }
export function locked(): never { throw new CannotShow('It is protected with a password.'); }
export function large(): never { throw new CannotShow('It is too large to show here.'); }
export function check(ok: unknown): asserts ok { if (!ok) bad(); }

export function part(bytes: Bytes, at: number, size: number): Bytes {
  check(at >= 0 && size >= 0 && at + size <= bytes.length);
  return bytes.subarray(at, at + size);
}

export function u16(bytes: Bytes, at: number): number {
  check(at >= 0 && at + 2 <= bytes.length);
  return bytes[at] | bytes[at + 1] << 8;
}

/** A length that may lie left of zero. */
export const i16 = (bytes: Bytes, at: number): number => u16(bytes, at) << 16 >> 16;

export function u32(bytes: Bytes, at: number): number {
  return u16(bytes, at) + u16(bytes, at + 2) * 65536;
}

const unicode = new TextDecoder('utf-16le', { ignoreBOM: true });
const western = new TextDecoder('windows-1252');
export const wide = (bytes: Bytes): string => unicode.decode(bytes);
export const ansi = (bytes: Bytes): string => western.decode(bytes);

/** A Unicode string stored without the high zero byte of each letter, not a local code page. */
export function narrow(bytes: Bytes): string {
  let text = '';
  for (let at = 0; at < bytes.length; at += 8192) text += String.fromCharCode(...bytes.subarray(at, at + 8192));
  return text;
}

export function alphabet(page: number): string {
  switch (page) {
    case 65001: return 'utf-8';
    case 1200: return 'utf-16le';
    case 932: return 'shift_jis';
    case 936: return 'gbk';
    case 949: return 'euc-kr';
    case 950: return 'big5';
    case 10000: return 'macintosh';
    case 28591: return 'iso-8859-1';
    default: return page >= 1250 && page <= 1258 ? 'windows-' + page : 'windows-1252';
  }
}
