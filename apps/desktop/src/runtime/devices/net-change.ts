// 30.11.2026 (identity-sync P1): a switch from Wi-Fi to a cable, or a new address without an offline phase, was noticed only
// by the watchdogs – the meeting-server connection after up to 90 s, a link between PCs after 60–75 s of silence
// (http/keepalive.ts) – because the window's 'online' fires only after a full offline (and a headless runtime hears none).
// Now one print of this PC's interface addresses is compared every NET_CHECK_MS (the keepalive's 15 s, one unref'd timer,
// one cheap system call); on a change the devices wiring (devices/connect.ts) cuts every socket whose own address left this
// PC (it cannot carry another byte), probes the meeting-server connection and redials the mesh – about 20 s at most.
// Owns: the print, the test whether a socket's own address is gone, and that one timer. Never: closes or dials anything.

import { networkInterfaces } from 'node:os';
import { KEEPALIVE_MS } from '../http/keepalive.ts';

export const NET_CHECK_MS = KEEPALIVE_MS;
type Interfaces = ReturnType<typeof networkInterfaces>;

const plain = (address: string) => address.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '').replace(/%.*$/, '').toLowerCase();

/** This PC's own addresses, sorted, as one text – loopback and link-local (fe80::, 169.254.x.x) left out: they say nothing about the network. */
export function addressPrint(interfaces: Interfaces = networkInterfaces()): string {
  const out = new Set<string>();
  for (const list of Object.values(interfaces)) {
    for (const entry of list ?? []) {
      const address = plain(entry.address);
      if (!entry.internal && !address.startsWith('fe80:') && !address.startsWith('169.254.')) out.add(address);
    }
  }
  return [...out].sort().join(',');
}

/**
 * True when a socket's own (local) address is no longer on this PC; undefined when the socket does not tell (not yet
 * connected, a test socket). Reads the `ws` socket's TCP socket – the same look channel.ts logs a socket error with.
 */
export function localGone(ws: unknown, interfaces?: Interfaces): boolean | undefined {
  const address = (ws as { _socket?: { localAddress?: string } } | undefined)?._socket?.localAddress;
  if (!address) return undefined;
  try {
    const own = plain(address);
    return !Object.values(interfaces ?? networkInterfaces()).some((list) => list?.some((entry) => plain(entry.address) === own));
  } catch { return undefined; }
}

/** True when a socket goes out over IPv6, where a router translates no port; false over IPv4 and when it does not tell. */
export function overIpv6(ws: unknown): boolean {
  const address = (ws as { _socket?: { remoteAddress?: string } } | undefined)?._socket?.remoteAddress;
  return Boolean(address && plain(address).includes(':'));
}

/** Calls `changed` each time the print moved since the last check (every `every` ms); returns the stop. */
export function watchNetwork(changed: () => void, options: { every?: number; print?: () => string } = {}): () => void {
  const read = () => { try { return (options.print ?? addressPrint)(); } catch { return last; } };
  let last = '';
  last = read();
  const timer = setInterval(() => {
    const now = read();
    if (now === last) return;
    last = now;
    try { changed(); } catch { /* the wiring logs its own failures */ }
  }, options.every ?? NET_CHECK_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}
