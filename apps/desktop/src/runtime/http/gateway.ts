// The system's default IPv4 gateway – where the home router really is (08.12.2026, task 3.1.115: an A1 Zyxel at
// 10.0.0.138 was never asked by port mapping, which only guessed x.x.x.1 of each subnet, WSL and Hyper-V ones too).
// Read from the routing table: Linux /proc/net/route, Windows `route print -4 0.0.0.0`, macOS/BSD `route -n get default`;
// the default IPv6 gateway likewise (http/pinhole.ts asks it for a firewall pinhole).
// Owns: reading and parsing that table, and which address of this PC faces a router.
// Never: changes a route, or asks the router anything (http/portmap.ts does).

import { readFile } from 'node:fs/promises';
import type os from 'node:os';
import { execFile } from '../../host/child-process.ts';

const TIMEOUT_MS = 2_000;
const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/;

/** A gateway that can be a home router: IPv4, not unset, loopback, link-local, carrier-grade/tailnet (100.64/10) or multicast. */
function routerLike(ip: string): boolean {
  if (!IPV4.test(ip)) return false;
  const [a, b] = ip.split('.').map(Number);
  return a > 0 && a !== 127 && !(a === 169 && b === 254) && !(a === 100 && b >= 64 && b <= 127) && a < 224;
}

/**
 * The default IPv4 gateways in a routing table's text, best route first: Linux `/proc/net/route` (hex, little-endian),
 * Windows `route print -4 0.0.0.0` (its words are in the system's language, its numbers are not), macOS/BSD
 * `route -n get default`.
 */
export function parseGateways(platform: NodeJS.Platform, text: string): string[] {
  const found: Array<{ ip: string; metric: number }> = [];
  if (platform === 'linux' || platform === 'android') {
    for (const line of text.split('\n').slice(1)) {
      // Iface Destination Gateway Flags RefCnt Use Metric Mask …; flag 2 = RTF_GATEWAY.
      const [, destination, gateway, flags, , , metric, mask = '00000000'] = line.trim().split(/\s+/);
      if (destination !== '00000000' || mask !== '00000000' || !gateway || !(parseInt(flags, 16) & 2)) continue;
      const n = parseInt(gateway, 16);
      found.push({ ip: [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24].join('.'), metric: Number(metric) || 0 });
    }
  } else if (platform === 'win32') {
    for (const match of text.matchAll(/^\s*0\.0\.0\.0\s+0\.0\.0\.0\s+(\S+)\s+\S+\s+(\d+)\s*$/gm)) found.push({ ip: match[1], metric: Number(match[2]) });
  } else {
    const match = /^\s*gateway:\s*(\S+)\s*$/m.exec(text);
    if (match) found.push({ ip: match[1], metric: 0 });
  }
  return [...new Set(found.filter((route) => routerLike(route.ip)).sort((a, b) => a.metric - b.metric).map((route) => route.ip))];
}

/** The system's default IPv4 gateways, best first; [] when its routing table can't be read. */
export async function defaultGateways(platform: NodeJS.Platform = process.platform): Promise<string[]> {
  try {
    if (platform === 'linux' || platform === 'android') return parseGateways(platform, await readFile('/proc/net/route', 'utf8'));
    const [file, args] = platform === 'win32'
      ? [`${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\route.exe`, ['print', '-4', '0.0.0.0']]
      : ['/sbin/route', ['-n', 'get', 'default']];
    const text = await new Promise<string>((resolve) => {
      execFile(file, args, { timeout: TIMEOUT_MS, windowsHide: true, encoding: 'latin1' }, (error, stdout) => resolve(error ? '' : String(stdout)));
    });
    return parseGateways(platform, text);
  } catch { return []; }
}

/**
 * The default IPv6 gateways (b7 G1, 20.12.2026: where the router's PCP server listens), each with its scope as dgram
 * needs it for a link-local address (fe80::1%12 on Windows, fe80::1%wlan0 elsewhere): Linux `/proc/net/ipv6_route`,
 * Windows `route print -6 ::/0` (its "If" column is the scope), macOS/BSD `route -n get -inet6 default`.
 */
export function parseGateways6(platform: NodeJS.Platform, text: string): string[] {
  const found: string[] = [];
  if (platform === 'linux' || platform === 'android') {
    for (const line of text.split('\n')) {
      // destination length source length next-hop metric refcnt use flags interface (hex, no colons)
      const [destination, length, , , hop, , , , , name] = line.trim().split(/\s+/);
      if (destination !== '0'.repeat(32) || length !== '00' || !hop || /^0+$/.test(hop) || !name) continue;
      found.push(`${hop.match(/.{4}/g)!.map((group) => group.replace(/^0+(?=.)/, '')).join(':')}%${name}`);
    }
  } else if (platform === 'win32') {
    for (const match of text.matchAll(/^\s*(\d+)\s+\d+\s+::\/0\s+([0-9a-f:]+)\s*$/gim)) found.push(match[2].toLowerCase().startsWith('fe80:') ? `${match[2]}%${match[1]}` : match[2]);
  } else {
    const match = /^\s*gateway:\s*([0-9a-f:]+(?:%\S+)?)\s*$/im.exec(text);
    if (match) found.push(match[1]);
  }
  return [...new Set(found)];
}

/** The system's default IPv6 gateways; [] when its routing table can't be read. */
export async function defaultGateways6(platform: NodeJS.Platform = process.platform): Promise<string[]> {
  try {
    if (platform === 'linux' || platform === 'android') return parseGateways6(platform, await readFile('/proc/net/ipv6_route', 'utf8'));
    const [file, args] = platform === 'win32'
      ? [`${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\route.exe`, ['print', '-6', '::/0']]
      : ['/sbin/route', ['-n', 'get', '-inet6', 'default']];
    const text = await new Promise<string>((resolve) => {
      execFile(file, args, { timeout: TIMEOUT_MS, windowsHide: true, encoding: 'latin1' }, (error, stdout) => resolve(error ? '' : String(stdout)));
    });
    return parseGateways6(platform, text);
  } catch { return []; }
}

/** This PC's LAN address in the router's subnet (by its netmask, else a /24 match), or undefined. */
export function subnetAddress(router: string, interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]>): string | undefined {
  const lan = Object.values(interfaces).flatMap((entries) => entries ?? []).filter((entry) => !entry.internal && entry.family === 'IPv4');
  const num = (ip: string) => ip.split('.').reduce((sum, part) => sum * 256 + Number(part), 0);
  const inMask = lan.find((entry) => {
    const block = 2 ** 32 - num(entry.netmask); // addresses in the subnet: 256 for 255.255.255.0
    const network = (ip: string) => num(ip) - (num(ip) % block);
    return block > 1 && block < 2 ** 32 && network(entry.address) === network(router);
  });
  const prefix = router.split('.').slice(0, 3).join('.');
  return inMask?.address ?? lan.find((entry) => entry.address.startsWith(`${prefix}.`))?.address;
}

/** This PC's LAN address in the router's subnet, else its first LAN address. */
export function localAddressFor(router: string, interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]>): string | undefined {
  return subnetAddress(router, interfaces)
    ?? Object.values(interfaces).flatMap((entries) => entries ?? []).find((entry) => !entry.internal && entry.family === 'IPv4')?.address;
}
