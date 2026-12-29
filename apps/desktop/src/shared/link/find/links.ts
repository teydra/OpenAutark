// The two addresses that carry a root (28.12.2026). Neither part behind the # ever reaches a server.
//   QR          https://openautark.com/my-id/#id2.<91 characters>.id   68 bytes: version 2 | purpose | fingerprint of the showing
//               device (32) | value (16) | three local addresses, IPv4 and port (6 each); places not used are zeros, at the end
//               A company's begins with …/pair/#id2.: a phone's own camera opens Autark with that address. It is read
//               under either; a device's or a friend's stands under /my-id/ alone.
//   guest link  https://openautark.com/meet/#3-<33 characters>   one number, highest byte first: 8 bytes that name the host's
//               key | 16 random bytes; 58 letters, none easily taken for another; `1` (nothing) fills it up in front
// The characters have one spelling: what does not come out the same when written again is refused.
// Bytes: test/link-vectors/find-v1.json, `qr` and `link`.
// Owns: writing and reading both. Never: whether a value is still open, or who may come in.

import { b64url, concat, hex, own, readU32, utf8, type Bytes } from '../../bytes.ts';
import { sha256 } from '../crypto.ts';
import { ipKind, isPort } from './address.ts';
import { readB64u, type Want } from './messages.ts';

export const QR_START = 'https://openautark.com/my-id/#id2.';
/** How a company's begins; Android opens the app for this path (AndroidManifest.xml). */
export const COMPANY_QR_START = 'https://openautark.com/pair/#id2.';
const QR_END = '.id';
const QR_VERSION = 2;
const QR_BYTES = 68;
const PURPOSES: readonly Want[] = ['device', 'person', 'company'];
const PLACES = 50;
const PLACE = 6;
export const MOST_PLACES = 3;
/** The app listens above the ports a system keeps for itself. */
const LEAST_PORT = 1024;

export interface Qr { want: Want; /** SHA-256 of the showing device's Ed25519 key. */ fingerprint: Bytes; value: Bytes; /** `ip:port`, IPv4. */ at: string[] }

export function qrText({ want, fingerprint, value, at }: Qr): string {
  if (!PURPOSES.includes(want) || fingerprint.length !== 32 || value.length !== 16 || at.length > MOST_PLACES) throw new Error('not a code');
  const out = new Uint8Array(QR_BYTES);
  out.set([QR_VERSION, PURPOSES.indexOf(want) + 1]);
  out.set(fingerprint, 2);
  out.set(value, 34);
  at.forEach((place, i) => {
    const [ip = '', port = ''] = place.split(':');
    if (ipKind(ip) !== 4 || !isPort(port, LEAST_PORT)) throw new Error(`not a local address: ${place}`);
    out.set([...ip.split('.').map(Number), Number(port) >> 8, Number(port) & 255], PLACES + i * PLACE);
  });
  return `${want === 'company' ? COMPANY_QR_START : QR_START}${b64url(out)}${QR_END}`;
}

/** What a scanned text says; undefined: it is no such code. */
export function readQr(text: unknown): Qr | undefined {
  if (typeof text !== 'string' || !text.endsWith(QR_END)) return undefined;
  const start = [QR_START, COMPANY_QR_START].find((one) => text.startsWith(one));
  if (!start) return undefined;
  const bytes = readB64u(text.slice(start.length, -QR_END.length), QR_BYTES);
  const want = PURPOSES[(bytes?.[1] ?? 0) - 1];
  if (!bytes || bytes[0] !== QR_VERSION || !want || start === COMPANY_QR_START && want !== 'company') return undefined;
  const at: string[] = [];
  let ended = false;
  for (let from = PLACES; from < QR_BYTES; from += PLACE) {
    const place = bytes.subarray(from, from + PLACE);
    if (place.every((byte) => byte === 0)) { ended = true; continue; }
    const port = place[4]! << 8 | place[5]!;
    if (ended || port < LEAST_PORT) return undefined;
    at.push(`${place.subarray(0, 4).join('.')}:${port}`);
  }
  return { want, fingerprint: bytes.slice(2, 34), value: bytes.slice(34, PLACES), at };
}

// ------------------------------------------------------------------ guest link

export const LINK_START = 'https://openautark.com/meet/#3-';
export const LETTERS = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const LINK_CHARS = 33;
const LINK_BYTES = 24;
const HOST_BYTES = 8;

export interface GuestLink { /** The 33 characters, which give the root. */ text: string; /** The start of the host key's hash, which gives the relay order. */ host: Bytes; secret: Bytes }

/** The 8 bytes that name the host with this Ed25519 key. */
export const hostOf = async (pub: Uint8Array): Promise<Bytes> => (await sha256(utf8(`autark-meet-v3|${b64url(pub)}`))).slice(0, HOST_BYTES);

/** The 33 characters for a host and 16 fresh random bytes. */
export function linkText(host: Uint8Array, secret: Uint8Array): string {
  if (host.length !== HOST_BYTES || secret.length !== LINK_BYTES - HOST_BYTES) throw new Error('a guest link holds 8 bytes of the host and 16 random ones');
  let rest = BigInt(`0x${hex(concat(host, secret))}`);
  let text = '';
  for (let i = 0; i < LINK_CHARS; i++, rest /= 58n) text = LETTERS[Number(rest % 58n)]! + text;
  return text;
}

/** The parts of the 33 characters; undefined: another length, a letter that is never used, or more than 24 bytes. */
export function readLink(text: unknown): GuestLink | undefined {
  if (typeof text !== 'string' || text.length !== LINK_CHARS) return undefined;
  const digits = [...text].map((letter) => LETTERS.indexOf(letter));
  if (digits.includes(-1)) return undefined;
  const value = digits.reduce((sum, digit) => sum * 58n + BigInt(digit), 0n);
  if (value >> BigInt(LINK_BYTES * 8)) return undefined;
  const bytes = own(Uint8Array.from(value.toString(16).padStart(LINK_BYTES * 2, '0').match(/../g)!, (pair) => parseInt(pair, 16)));
  return { text, host: bytes.slice(0, HOST_BYTES), secret: bytes.slice(HOST_BYTES) };
}
