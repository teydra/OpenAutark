// The system's default IPv4 gateway – where the home router really is (08.12.2026, task 3.1.115: an A1 Zyxel at
// 10.0.0.138 was never asked by port mapping, which only guessed x.x.x.1 of each subnet, WSL and Hyper-V ones too).
// Read from the routing table: Linux /proc/net/route, Windows `route print -4 0.0.0.0`, macOS/BSD `route -n get default`.
// Owns: reading and parsing that table. Never: changes a route, or asks the router anything (http/portmap.ts does).

import { readFile } from 'node:fs/promises';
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

