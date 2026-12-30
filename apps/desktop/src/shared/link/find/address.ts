// Addresses as they stand in a message, an SDP and a QR (28.12.2026). One spelling rule for every platform, written out here
// because the parsers of Node, Java and Swift do not agree on the odd ones (leading zeros, a dotted end, a zone):
//   IPv4  four numbers 0-255 without leading zeros
//   IPv6  groups of 1-4 hex digits, eight of them, or fewer with one `::`; no dotted end, no zone
// Owns: this question. Never: whether an address can be reached, or whose it is.

/** 4 or 6 when `text` is an address, else undefined. */
export function ipKind(text: string): 4 | 6 | undefined {
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(text)) return text.split('.').every((part) => String(Number(part)) === part && Number(part) <= 255) ? 4 : undefined;
  const halves = text.split('::');
  if (halves.length > 2) return undefined;
  const groups = halves.flatMap((half) => (half === '' ? [] : half.split(':')));
  if (!groups.every((group) => /^[0-9a-fA-F]{1,4}$/.test(group))) return undefined;
  return (halves.length === 2 ? groups.length <= 7 : groups.length === 8) ? 6 : undefined;
}

export const isPort = (text: string, least = 1): boolean => /^[1-9]\d{0,4}$/.test(text) && Number(text) >= least && Number(text) <= 65_535;

/** 4 or 6 when `text` is `ip:port` or `[ip6]:port`, else undefined. */
export function placeKind(text: string): 4 | 6 | undefined {
  const [, ip6, ip4, port] = /^(?:\[([0-9a-fA-F:]+)\]|([0-9.]+)):(\d+)$/.exec(text) ?? [];
  if (port === undefined || !isPort(port)) return undefined;
  return ip6 !== undefined ? (ipKind(ip6) === 6 ? 6 : undefined) : ipKind(ip4!) === 4 ? 4 : undefined;
}

/** False where a `placeKind` address means this device itself, only its own cable, or many at once: nobody is dialed there. */
export function isElsewhere(place: string): boolean {
  const ip = place.slice(0, place.lastIndexOf(':')).replace(/[[\]]/g, '');
  if (!ip.includes(':')) return elsewhere4(ip.split('.').map(Number));
  const [head = [], tail = []] = ip.split('::').map((half) => (half === '' ? [] : half.split(':').map((group) => parseInt(group, 16))));
  const all = [...head, ...new Array<number>(8 - head.length - tail.length).fill(0), ...tail];
  // `::`, `::1` and an IPv4 address written as IPv6.
  if (all.slice(0, 5).every((one) => one === 0) && (all[5] === 0 || all[5] === 0xffff)) return elsewhere4([all[6]! >> 8, all[6]! & 255]);
  return all[0]! < 0xff00 && (all[0]! & 0xffc0) !== 0xfe80;
}
const elsewhere4 = ([a, b]: number[]): boolean => a !== 0 && a !== 127 && a! < 224 && !(a === 169 && b === 254);

/** 4 or 6 when `text` is `turn:<place>?transport=udp` or `=tcp`, else undefined. */
export function turnKind(text: string): 4 | 6 | undefined {
  const [, place] = /^turn:([^?]+)\?transport=(?:udp|tcp)$/.exec(text) ?? [];
  return place === undefined ? undefined : placeKind(place);
}
