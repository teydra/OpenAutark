// The addresses other PCs dial for the peer listener (linked PCs, http/peer-server.ts).
// Owns: listing LAN and tailnet addresses in preference order and (B-078) the global IPv6 addresses among the peer
// addresses.
// Never: binds sockets (the peer listener does) or decides what is exposed.

import os from 'node:os';

export type InterfacesFn = () => NodeJS.Dict<os.NetworkInterfaceInfo[]>;

/** 100.64.0.0/10 is Tailscale's CGNAT range. */
export function isTailscaleIp(ip: string): boolean {
  const [a, b] = ip.split('.').map(Number);
  return a === 100 && b >= 64 && b <= 127;
}

export function lanAddresses(interfaces: InterfacesFn = os.networkInterfaces): { lan: string[]; tailnet: string[] } {
  const lan: string[] = [];
  const tailnet: string[] = [];
  for (const entries of Object.values(interfaces())) {
    for (const entry of entries ?? []) {
      if (entry.internal || entry.family !== 'IPv4') continue;
      if (isTailscaleIp(entry.address)) tailnet.push(entry.address);
      else lan.push(entry.address); // includes 169.254/16 link-local (direct cable)
    }
  }
  return { lan, tailnet };
}

/** PeerInfo carries at most this many addresses (devices/pair-proof.ts). */
export const MAX_PEER_ADDRESSES = 8;

const isLinkLocal = (ip: string): boolean => ip.startsWith('169.254.');
/** At most this many global IPv6 addresses go into the peer addresses (privacy addresses come and go). */
const MAX_IPV6 = 2;

/** B-078: this PC's global unicast IPv6 addresses (2000::/3 – not loopback, link-local fe80::/10 or ULA fc00::/7): reachable from outside without the router. */
export function globalIpv6(interfaces: InterfacesFn = os.networkInterfaces): string[] {
  const out: string[] = [];
  for (const entries of Object.values(interfaces())) {
    for (const entry of entries ?? []) {
      if (entry.internal || entry.family !== 'IPv6' || entry.scopeid) continue;
      if (/^[23][0-9a-f]{3}:/i.test(entry.address) && !/^2001:0?:/i.test(entry.address)) out.push(entry.address.toLowerCase()); // not Teredo (2001::/32)
    }
  }
  return [...new Set(out)];
}

/**
 * Base URLs other PCs can dial for pairing/peer links (never localhost): tailnet first, then the
 * LAN, this PC's global IPv6 addresses (B-078), link-local (169.254/16, a direct cable) last; 'tailscale' lists
 * tailnet addresses only.
 */
export function peerAddresses(port: number, interfaces?: InterfacesFn, mode: 'lan' | 'tailscale' = 'lan'): string[] {
  const { lan, tailnet } = lanAddresses(interfaces);
  const v6 = mode === 'tailscale' ? [] : globalIpv6(interfaces).slice(0, MAX_IPV6).map((ip) => `[${ip}]`);
  const ips = mode === 'tailscale' ? tailnet : [...tailnet, ...lan.filter((ip) => !isLinkLocal(ip)), ...v6, ...lan.filter(isLinkLocal)];
  return [...new Set(ips)].slice(0, MAX_PEER_ADDRESSES).map((ip) => `http://${ip}:${port}`);
}
