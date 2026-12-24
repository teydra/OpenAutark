// The code a person's own device shows for a new one to scan (My ID, 24.12.2026). It saves typing the number and gives the
// request a place of its own; the two digits are typed all the same.
// - It holds the number, the fingerprint of the device that shows it, where that one listens on its own network, and a random
//   value. The value is never sent: the request carries a mark made from it (shared/link/digit-proof.ts).
// - It stands behind `#`, so a camera that opens it as a link gives nothing to the web server, and it has a path of its own and
//   never ends in digits: installed apps take nine digits after the last `#` as a company's code.
// Bytes: version 1, number (4, big endian), fingerprint (32), value (16), then up to 3 times address (4) and port (2); base64url.
// Owns: this one text, both ways. Never: when a value is made or dropped (runtime/person/join/desk.ts), companies' codes.

import { isPersonNumber } from './proof.ts';

export interface ScanCode {
  number: string;
  /** Fingerprint of the device that shows it (hex). */
  device: string;
  value: Uint8Array;
  /** IPv4 `address:port` on its own network; empty when it listens nowhere. */
  at: string[];
}

export const SCAN_START = 'https://openautark.com/my-id/#id1.';
const SCAN_END = '.id';
const VERSION = 1;
const FIXED = 1 + 4 + 32 + 16;
const PLACE = 6;
export const MOST_PLACES = 3;

const toText = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const toBytes = (text: string): Uint8Array => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (char) => char.charCodeAt(0));

function placeIn(text: string): number[] | undefined {
  const [, address, port] = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})$/.exec(text) ?? [];
  const parts = address?.split('.').map(Number);
  const to = Number(port);
  return parts?.every((part) => part <= 255) && to >= 1024 && to <= 65_535 ? [...parts, to >> 8, to & 255] : undefined;
}

export function scanText({ number, device, value, at }: ScanCode): string {
  if (!isPersonNumber(number) || !/^[0-9a-f]{64}$/.test(device) || value.length !== 16) throw new Error('not a code of a My ID');
  const nine = Number(number);
  const places = at.map(placeIn).filter((place) => place !== undefined).slice(0, MOST_PLACES);
  const bytes = [VERSION, nine >>> 24, (nine >>> 16) & 255, (nine >>> 8) & 255, nine & 255, ...device.match(/../g)!.map((pair) => parseInt(pair, 16)), ...value, ...places.flat()];
  return SCAN_START + toText(Uint8Array.from(bytes)) + SCAN_END;
}

/** What a scanned text says; undefined: it is not the code of a My ID. */
export function readScan(text: unknown): ScanCode | undefined {
  if (typeof text !== 'string' || text.length > 200 || !text.startsWith(SCAN_START) || !text.endsWith(SCAN_END)) return undefined;
  const inside = text.slice(SCAN_START.length, -SCAN_END.length);
  if (!/^[\w-]{71,95}$/.test(inside)) return undefined;
  let bytes: Uint8Array;
  try { bytes = toBytes(inside); } catch { return undefined; }
  const more = bytes.length - FIXED;
  if (bytes[0] !== VERSION || more < 0 || more % PLACE || more / PLACE > MOST_PLACES || toText(bytes) !== inside) return undefined;
  const number = String(((bytes[1]! << 24) | (bytes[2]! << 16) | (bytes[3]! << 8) | bytes[4]!) >>> 0).padStart(9, '0');
  if (!isPersonNumber(number)) return undefined;
  const at: string[] = [];
  for (let from = FIXED; from < bytes.length; from += PLACE) {
    const place = `${bytes.slice(from, from + 4).join('.')}:${(bytes[from + 4]! << 8) | bytes[from + 5]!}`;
    if (!placeIn(place)) return undefined;
    at.push(place);
  }
  return { number, device: [...bytes.slice(5, 37)].map((byte) => byte.toString(16).padStart(2, '0')).join(''), value: bytes.slice(37, FIXED), at };
}
