// 30.11.2026 (identity-sync P1): a switch from Wi-Fi to a cable, or a new address without an offline phase, was noticed only
// by the watchdogs – the meeting-server connection after up to 90 s, a link between PCs after 60–75 s of silence
// (http/keepalive.ts) – because the window's 'online' fires only after a full offline (and a headless runtime hears none).
// Now one print of this PC's interface addresses is compared every NET_CHECK_MS (the keepalive's 15 s, one unref'd timer,
// one cheap system call); on a change the devices wiring (devices/connect.ts) cuts every socket whose own address left this
// PC (it cannot carry another byte), probes the meeting-server connection and redials the mesh – about 20 s at most.
// 24.12.2026, inside the app of a phone: Android hides the interfaces, so the app sends the list (phone-nets.ts) and a change acts
// when its line arrives, not at the next check. There the print is the IPv4 addresses alone: a phone gets new IPv6 addresses
// all the time, and nothing has to be dialed again for one. An address that only came changes nothing either, since a new
// hotspot is first named by the answer to the runtime's own question and would end the very thing that asked.
// Owns: the print, the test whether a socket's own address is gone, and that one timer. Never: closes or dials anything.

import { networkInterfaces } from 'node:os';
import { KEEPALIVE_MS } from '../http/keepalive.ts';
import { addressOf, phoneNets } from './phone-nets.ts';

export const NET_CHECK_MS = KEEPALIVE_MS;
type Interfaces = ReturnType<typeof networkInterfaces>;

const plain = (address: string) => address.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '').replace(/%.*$/, '').toLowerCase();

/** Every address in the app's list, whatever its network, none until the first list came; undefined on a PC, where Node tells them. */
const phoneAddresses = () => {
  const nets = phoneNets();
  return nets && (nets.list() ?? []).flatMap((net) => net.addresses.flatMap((text) => addressOf(text) ?? []));
};
const loopback = (address: string) => address === '::1' || address.startsWith('127.');

/** This PC's own addresses, sorted, as one text – loopback and link-local (fe80::, 169.254.x.x) left out: they say nothing about the network. */
export function addressPrint(interfaces?: Interfaces): string {
  const out = new Set<string>();
  const phone = interfaces ? undefined : phoneAddresses();
  if (phone) {
    for (const { address, family } of phone) if (family === 4 && !loopback(address) && !address.startsWith('169.254.')) out.add(address);
    return [...out].sort().join(',');
  }
  for (const list of Object.values(interfaces ?? networkInterfaces())) {
    for (const entry of list ?? []) {
      const address = plain(entry.address);
      if (!entry.internal && !address.startsWith('fe80:') && !address.startsWith('169.254.')) out.add(address);
    }
  }
  return [...out].sort().join(',');
}

/**
 * True when a socket's own (local) address is no longer on this PC; undefined when the socket does not tell (not yet
 * connected, a test socket), or when not one address is known here, as on a phone before its app's first list or offline: a guess
 * would cut every live link, and one that is really gone ends by the keepalive.
 * Reads the `ws` socket's TCP socket – the same look channel.ts logs a socket error with.
 */
export function localGone(ws: unknown, interfaces?: Interfaces): boolean | undefined {
  const address = (ws as { _socket?: { localAddress?: string } } | undefined)?._socket?.localAddress;
  if (!address) return undefined;
  try {
    const own = plain(address);
    if (!interfaces && loopback(own)) return false; // the app's list leaves it out
    const here = (interfaces ? undefined : phoneAddresses()) ?? Object.values(interfaces ?? networkInterfaces()).flatMap((list) => list ?? []);
    return here.length ? !here.some((entry) => plain(entry.address) === own) : undefined;
  } catch { return undefined; }
}

/** True when a socket goes out over IPv6, where a router translates no port; false over IPv4 and when it does not tell. */
export function overIpv6(ws: unknown): boolean {
  const address = (ws as { _socket?: { remoteAddress?: string } } | undefined)?._socket?.remoteAddress;
  return Boolean(address && plain(address).includes(':'));
}

/**
 * Calls `changed` each time the print moved since the last check (every `every` ms); returns the stop. On a phone also when a
 * line of the app says the network changed or its list misses an address that was there – once: that check keeps the print too.
 */
export function watchNetwork(changed: () => void, options: { every?: number; print?: () => string } = {}): () => void {
  const read = () => { try { return (options.print ?? addressPrint)(); } catch { return last; } };
  let last = '';
  last = read();
  const check = (acts: (was: string, now: string) => boolean) => {
    const was = last;
    last = read();
    if (!acts(was, last)) return;
    try { changed(); } catch { /* the wiring logs its own failures */ }
  };
  const timer = setInterval(() => check((was, now) => now !== was), options.every ?? NET_CHECK_MS);
  timer.unref?.();
  const left = (was: string, now: string) => was !== '' && was.split(',').some((address) => !now.split(',').includes(address));
  const offLine = phoneNets()?.onLine((moved) => check((was, now) => moved || left(was, now)));
  return () => { clearInterval(timer); offLine?.(); };
}
