// 8-L3/6B1 (BUILD-LIST 20.12.2026, "Wake-on-LAN (magic packet before dispatching to a sleeping PC)"): a PC that is asleep
// or off has no app and no wake helper (wake.ts) to hear a wake – only its network card listens, for the magic packet:
// 6 × 0xFF and its MAC 16 times, as UDP broadcast to port 9 (and 7). MAC learning: each PC names its own wired and Wi-Fi
// MACs in its caps (`caps.macs`, mesh.ts start), which its links keep after it went (repo patch merges caps), so this
// PC still knows them when that PC sleeps.
// Sent: by the Start button (mesh.ts wake), once when an agent's call could not reach my own linked PC (call-ends.ts), at
// most once per PC in RESEND_MS, and when another of my PCs asks for it (sync/wake-near.ts): it is heard only in the network
// that PC is in. Whether the PC starts is its BIOS/adapter setting ("Wake on Magic Packet"); a woken PC's app connects by itself.
// Owns: the packet, the MAC list, its sending, whether a PC was last in this network and the Start button's order (helper,
// then packet). Never: sends to another person's PC, to a MAC no PC named, or beyond this network's broadcast addresses and
// the PC's last LAN addresses.

import dgram from 'node:dgram';
import os from 'node:os';
import { WorkforceError } from '../../shared/errors.ts';
import type { DeviceRecord } from './repo.ts';
import { ownPc } from './wake.ts';

export const WOL_PORTS = [9, 7] as const;
/** One packet series per PC at most this often. */
export const RESEND_MS = 10 * 60_000;
/** At most this many MACs a PC names. */
export const MAX_MACS = 6;

const MAC = /^([0-9a-f]{2})([:-]?)([0-9a-f]{2})\2([0-9a-f]{2})\2([0-9a-f]{2})\2([0-9a-f]{2})\2([0-9a-f]{2})$/i;

/** A MAC as aa:bb:cc:dd:ee:ff, or undefined for anything else, all zero or a broadcast/multicast address. */
export function normalMac(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const m = MAC.exec(value.trim());
  if (!m) return undefined;
  const bytes = [m[1], m[3], m[4], m[5], m[6], m[7]].map((part) => part!.toLowerCase());
  if (bytes.every((b) => b === '00') || (parseInt(bytes[0]!, 16) & 1) === 1) return undefined;
  return bytes.join(':');
}

/** The magic packet for one MAC: 102 bytes. */
export function magicPacket(mac: string): Buffer {
  const normal = normalMac(mac);
  if (!normal) throw new Error(`not a MAC: ${mac}`);
  const raw = Buffer.from(normal.replace(/:/g, ''), 'hex');
  const packet = Buffer.alloc(6 + 16 * 6, 0xff);
  for (let i = 0; i < 16; i++) raw.copy(packet, 6 + i * 6);
  return packet;
}

type Interfaces = ReturnType<typeof os.networkInterfaces>;

/** This PC's own physical MACs (IPv4 interfaces that are not internal, no virtual switch or VPN guess), for its caps. */
export function ownMacs(interfaces: Interfaces = os.networkInterfaces()): string[] {
  const out = new Set<string>();
  for (const [name, list] of Object.entries(interfaces)) {
    if (/vethernet|virtual|vmware|vbox|hyper-v|wsl|docker|tailscale|zerotier|loopback|bluetooth/i.test(name)) continue;
    for (const one of list ?? []) {
      if (one.internal || one.family !== 'IPv4') continue;
      const mac = normalMac(one.mac);
      if (mac) out.add(mac);
    }
  }
  return [...out].slice(0, MAX_MACS);
}

/** The IPv4 directed broadcast of each LAN interface here, and 255.255.255.255. */
export function broadcastTargets(interfaces: Interfaces = os.networkInterfaces()): string[] {
  const out = new Set<string>(['255.255.255.255']);
  for (const list of Object.values(interfaces)) {
    for (const one of list ?? []) {
      if (one.internal || one.family !== 'IPv4' || !one.netmask) continue;
      const ip = one.address.split('.').map(Number), mask = one.netmask.split('.').map(Number);
      if (ip.length !== 4 || mask.length !== 4 || ip[0] === 169) continue;
      out.add(ip.map((part, i) => (part & mask[i]!) | (~mask[i]! & 255)).join('.'));
    }
  }
  return [...out];
}

/** The private IPv4 hosts a PC was last reached at ("192.168.1.20:47812" → 192.168.1.20): a sleeping card still hears its own address. */
export function lanHosts(addresses: readonly string[]): string[] {
  const out = new Set<string>();
  for (const address of addresses) {
    const host = /^(?:[a-z]+:\/\/)?(\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?/i.exec(address.trim())?.[1];
    if (host && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) out.add(host);
  }
  return [...out].slice(0, 4);
}

const bits = (ip: string): number => ip.split('.').reduce((sum, part) => ((sum << 8) | Number(part)) >>> 0, 0);

/**
 * Whether that PC was last in a network this PC is in now; undefined when nothing it named can tell. Every interface here
 * counts, a virtual switch's too (it can carry the real address). An address both PCs have (a virtual network's usual .1) tells nothing.
 */
export function inNetworkOf(record: Pick<DeviceRecord, 'addresses'>, interfaces: Interfaces = os.networkInterfaces()): boolean | undefined {
  const nets = Object.values(interfaces).flatMap((list) => list ?? []).filter((one) => !one.internal && one.family === 'IPv4' && Boolean(one.netmask) && bits(one.netmask) !== 0);
  const hosts = lanHosts(record.addresses ?? []).filter((host) => !nets.some((one) => one.address === host));
  if (!hosts.length) return undefined;
  return hosts.some((host) => nets.some((one) => ((bits(host) ^ bits(one.address)) & bits(one.netmask)) === 0));
}

/** The socket the packets go through; tests give their own. */
export interface WolSocket { send(packet: Buffer, port: number, host: string): Promise<void>; close(): void }

export function udpSocket(): Promise<WolSocket> {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    socket.once('error', reject);
    socket.bind(0, () => {
      socket.off('error', reject);
      socket.on('error', () => undefined);
      socket.setBroadcast(true);
      resolve({
        send: (packet, port, host) => new Promise((done, fail) => socket.send(packet, port, host, (error) => (error ? fail(error) : done()))),
        close: () => { try { socket.close(); } catch { /* closed */ } },
      });
    });
  });
}

/** Sends each MAC's packet to every target and port; the number of packets that went out (0: none could be sent). */
export async function sendMagic(macs: readonly string[], targets: readonly string[], open: () => Promise<WolSocket> = udpSocket): Promise<number> {
  const packets = macs.map(normalMac).filter((mac): mac is string => Boolean(mac)).map(magicPacket);
  if (!packets.length || !targets.length) return 0;
  const socket = await open();
  let sent = 0;
  try {
    for (const packet of packets) for (const host of targets) for (const port of WOL_PORTS) {
      try { await socket.send(packet, port, host); sent++; } catch { /* that interface is down: the others still go */ }
    }
  } finally { socket.close(); }
  return sent;
}

/** The MACs a PC named in its caps. */
export const macsOf = (record: Pick<DeviceRecord, 'caps'> | undefined): string[] =>
  (Array.isArray(record?.caps.macs) ? record!.caps.macs : []).map(normalMac).filter((mac): mac is string => Boolean(mac)).slice(0, MAX_MACS);

/** A helper that is there has answered by now; the relays are asked for longer (wake.ts WAKE_REPLY_MS), and a PC that sleeps should not wait for that. */
const PACKET_AFTER_MS = 4_000;

const lastSent = new WeakMap<object, Map<string, number>>();

/**
 * Wakes a sleeping PC by its learned MACs: broadcast here and to its last LAN addresses. false without MACs, while a packet
 * for it went out within RESEND_MS (unless `force`, the person's Start button) or when nothing could be sent.
 */
export async function wakeOnLan(owner: object, record: DeviceRecord, options: { now: number; force?: boolean; open?: () => Promise<WolSocket>; interfaces?: Interfaces } ): Promise<boolean> {
  const macs = macsOf(record);
  if (!macs.length) return false;
  let sent = lastSent.get(owner);
  if (!sent) lastSent.set(owner, sent = new Map());
  const last = sent.get(record.id);
  if (!options.force && last !== undefined && options.now - last < RESEND_MS) return false;
  sent.set(record.id, options.now);
  const targets = [...broadcastTargets(options.interfaces), ...lanHosts(record.addresses ?? [])];
  try { return (await sendMagic(macs, targets, options.open)) > 0; } catch { return false; }
}

/**
 * Wakes a linked own PC (the Start button): the signed wake to its helper first (app closed – wake.ts), then, when no helper
 * answered, a packet by its learned MACs (asleep or off). `helper`: the helper took the wake, so that PC is on and its app is
 * starting. `packet`: only that went out, which proves nothing. A helper that answers but does not start it (`answered`): the PC is on, so its reason stands.
 */
export async function wakeOwn(owner: object, record: DeviceRecord | undefined, now: number, signedWake: () => Promise<void>): Promise<{ packet: boolean; helper: boolean }> {
  let sent: Promise<boolean> | undefined;
  const packet = () => sent ??= record && ownPc(record) ? wakeOnLan(owner, record, { now, force: true }) : Promise.resolve(false);
  const early = setTimeout(() => void packet(), PACKET_AFTER_MS); // a PC that is on does not mind it
  try { await signedWake(); return { packet: false, helper: true }; } catch (error) {
    const answered = error instanceof WorkforceError && error.details?.answered === true;
    if (answered || !(await packet())) throw error;
    return { packet: true, helper: false };
  } finally { clearTimeout(early); }
}

/** 8-L3: a packet for my own linked PC that a call could not reach and is not online, at most once per RESEND_MS. */
export const lanWakeOf = (owner: object, record: DeviceRecord | undefined, now: number): Promise<boolean> =>
  record && ownPc(record) && record.status !== 'online' ? wakeOnLan(owner, record, { now }) : Promise.resolve(false);