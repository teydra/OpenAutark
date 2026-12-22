// 2.1.113 (review, 22.12.2026): whether a stranger's address stays on the open web. A name alone does not tell: fritz.box is the
// router at home, and 192-168-1-1.nip.io is a public name for a private address. So the name is looked at, then every address
// it stands for: this PC, the home and company network, link-local and carrier-grade NAT (Tailscale's too) are none of a hit's business.
// Left open: the request looks the name up once more, so a name that changes its address within that moment is not caught.
// Owns: that verdict. Never: reads a page, or judges an address the person or the agent named itself (web.fetch).

import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

/** The addresses a name stands for; throws when it stands for none. */
export type AddressesOf = (host: string) => Promise<readonly string[]>;
export const addressesOf: AddressesOf = async (host) => (await lookup(host, { all: true, verbatim: true })).map((each) => each.address);

/** Not the open web; an IPv4 address written as IPv6 (::ffff:…) falls under its IPv4 rule. */
const CLOSED = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3]] as const) {
  CLOSED.addSubnet(net, bits, 'ipv4');
  CLOSED.addSubnet(`64:ff9b::${net}`, 96 + bits, 'ipv6'); // the same address as an IPv6-only network writes it (NAT64)
}
for (const [net, bits] of [['::', 96], ['64:ff9b:1::', 48], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8]] as const) CLOSED.addSubnet(net, bits, 'ipv6');

/** An address of the open web (with or without an IPv6 zone: a zone is always this PC's own link). */
export function publicAddress(address: string): boolean {
  const kind = isIP(address);
  return kind > 0 && !address.includes('%') && !CLOSED.check(address, kind === 6 ? 'ipv6' : 'ipv4');
}

/** A name that can be on the open web: no bare address, no name of a home or company network. */
export const publicName = (host: string): boolean => /^(?:[a-z0-9_-]+\.)+(?!local$|lan$|home$|internal$|intranet$|localhost$|localdomain$|corp$|arpa$)[a-z][a-z0-9-]+$/i.test(host);

/** Whether `host` is a public name and every address it stands for is one of the open web; throws when it cannot be looked up in time. */
export async function publicHost(host: string, addresses: AddressesOf, signal: AbortSignal): Promise<boolean> {
  if (!publicName(host)) return false;
  signal.throwIfAborted();
  let stop = (): void => undefined;
  const ended = new Promise<never>((_resolve, reject) => {
    stop = () => reject(signal.reason as Error);
    signal.addEventListener('abort', stop, { once: true });
  });
  try {
    const found = await Promise.race([addresses(host), ended]);
    return found.length > 0 && found.every(publicAddress);
  } finally { signal.removeEventListener('abort', stop); }
}
