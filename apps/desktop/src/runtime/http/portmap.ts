// Automatic port mapping of the peer listener on the home router (D4, owner 06.11.2026: "dass die PCs selber als
// feste IP-Adresse oder Server dienen"), so my other PCs, my company and phones reach this PC directly and the hosted
// meeting server carries less. While the peer listener is open in 'lan' mode: NAT-PMP (RFC 6886, UDP 5351 at the
// router; PCP routers answer it too) first, then UPnP-IGD (SSDP discovery, SOAP AddPortMapping on the WAN connection
// service; its answer counts only from a router address, with the control URL on that host). The mapping is renewed
// at half its lease (a failed renewal is tried again by the work pace; Einfach-Runde 29.11.2026: one waiting rule, shared/flow/again.ts) and deleted when the listener closes. A router outside address
// that is private or carrier-grade NAT (10/8, 172.16/12, 192.168/16, 100.64/10) reaches nobody outside: then nothing is
// advertised. Own small implementation (no dependency); everything here is best effort.
// The router is the system's default gateway (http/gateway.ts, 08.12.2026); the first-host guess only when that is
// unreadable. Each step of a try says its why in one info line ('port mapping step'), never with an address in it;
// a try that ends like the one before (a lease renewal, a retry) is only counted, so the log shows changes.
// 22.12.2026: the meeting relay on a company PC (runtime/calls/relay) maps its port the same way while another device is linked or
// a meeting needs it, for UDP and TCP; its lease is short, so that a PC that loses its power leaves no open port behind.
// Owns: finding the router, mapping, renewing and removing one port, and the public base URL it gives; the pace of such an
// address (PortKeeper, also for http/pinhole.ts and http/outside-address.ts).
// 1.1.2027: and a port for each try of a device that joins (devices/rendezvous/join-door.ts), gone when the try ends.
// Never: opens any port but the peer listener's, the meeting relay's and such a try's, asks for a mapping without an end, changes firewall rules (the router's IPv6 pinhole: http/pinhole.ts),
// or polls (one renewal timer per mapping).

import { createSocket, type Socket } from 'node:dgram';
import os from 'node:os';
import { PACE, againIn } from '../../shared/flow/again.ts';
import type { Logger } from '../contracts.ts';
import { defaultGateways, localAddressFor, subnetAddress } from './gateway.ts';

/**
 * A mapping in place: the outside address and port, and how to remove it. Where several openings stand in one, `lease`
 * is the shortest (it says when to renew) and `until` the moment the last of them ends (it says how long to remove).
 */
export interface Mapped { url: string; via: 'nat-pmp' | 'upnp' | 'pcp' | 'upnp-pinhole' | 'stun'; lease: number; until?: number; remove(): Promise<void> }

/** The router's UPnP service that last answered. Several maps may share one, so that the next asks it at once instead of searching. */
export interface FoundRouter { service?: { type: string; control: string } }

export interface PortMapDeps {
  log: () => Logger;
  found?: FoundRouter;
  /** The system's default IPv4 gateways (default defaultGateways(): its routing table; tests pass a fixed list). */
  routes?: () => Promise<string[]>;
  /** This PC's interfaces (default os.networkInterfaces; tests pass a fixed set). */
  interfaces?: () => NodeJS.Dict<os.NetworkInterfaceInfo[]>;
  /** UDP (tests pass a fake). */
  udp?: () => Socket;
  fetch?: typeof globalThis.fetch;
  /** Lease asked for, seconds (default 3600). */
  lease?: number;
  /** What passes (default TCP). */
  protocol?: 'TCP' | 'UDP';
  /** What the router's own page calls it (UPnP; default 'Autark peer'). */
  title?: string;
  /** Outside ports tried beyond the first when a router says no to it, as with a second PC in the same home (UPnP; default none). */
  spare?: number;
  /** How far above the first port the spare ones begin (default 1: the next one). */
  spareAt?: number;
}

/** NAT-PMP's and PCP's UDP port at the router. */
export const PMP_PORT = 5351;
export const SSDP = { host: '239.255.255.250', port: 1900 };
const WAN = /urn:schemas-upnp-org:service:WAN(?:IP|PPP)Connection:\d/;
export const TIMEOUT_MS = 2_000;
/** No further outside port is tried this long after the first: a router that has gone silent holds up no stop. */
const TRIES_MS = 2 * TIMEOUT_MS;

/** An outside IPv4 address nobody outside can reach (private, carrier-grade NAT, loopback, link-local, unset). */
export function unreachableIp(ip: string): boolean {
  const [a, b] = ip.split('.').map(Number);
  return !(a > 0) || a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || a >= 224;
}

/** The first host of each LAN IPv4 subnet (192.168.1.37/24 → 192.168.1.1): where home routers sit. */
export function guessGateways(interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces()): string[] {
  const out: string[] = [];
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.internal || entry.family !== 'IPv4' || entry.address.startsWith('169.254.') || entry.address.startsWith('100.')) continue;
      const ip = entry.address.split('.').map(Number);
      const mask = entry.netmask.split('.').map(Number);
      const net = ip.map((part, index) => part & mask[index]);
      net[3] += 1;
      out.push(net.join('.'));
    }
  }
  return [...new Set(out)];
}

/** A NAT-PMP request: 0 = outside address, 1 = map UDP, 2 = map TCP (internal port, suggested outside port, lease; lease 0 removes). */
export function pmpRequest(op: 0 | 1 | 2, port = 0, lease = 0): Buffer {
  if (op === 0) return Buffer.from([0, 0]);
  const out = Buffer.alloc(12);
  out.writeUInt8(0, 0); out.writeUInt8(op, 1); out.writeUInt16BE(port, 4); out.writeUInt16BE(port, 6); out.writeUInt32BE(lease, 8);
  return out;
}

/** A NAT-PMP answer: the outside address (op 128) or the mapping (op 129 UDP, 130 TCP); undefined for an error or another shape. */
export function pmpAnswer(data: Buffer): { ip?: string; port?: number; lease?: number } | undefined {
  if (data.length < 12 || data[0] !== 0 || data.readUInt16BE(2) !== 0) return undefined;
  if (data[1] === 128) return { ip: [...data.subarray(8, 12)].join('.') };
  if ((data[1] === 129 || data[1] === 130) && data.length >= 16) return { port: data.readUInt16BE(10), lease: data.readUInt32BE(12) };
  return undefined;
}

/** Sends `message` to host:port (and to `also`, whose send errors don't end it); the first answer `accept` takes, or
 *  undefined after TIMEOUT_MS. */
export function ask(socket: Socket, host: string, port: number, message: Buffer, accept: (data: Buffer) => unknown, also: Array<[string, number]> = []): Promise<unknown> {
  return new Promise((resolve) => {
    const done = (value: unknown) => { clearTimeout(timer); socket.off('message', onMessage); resolve(value); };
    const onMessage = (data: Buffer) => { const value = accept(data); if (value !== undefined) done(value); };
    const timer = setTimeout(() => done(undefined), TIMEOUT_MS);
    socket.on('message', onMessage);
    for (const [otherHost, otherPort] of also) socket.send(message, otherPort, otherHost, () => undefined);
    socket.send(message, port, host, (error) => { if (error) done(undefined); });
  });
}

/** One SOAP action on the router's WAN connection service; the response text, null when the router says no, undefined without an answer. */
export async function soap(fetcher: typeof globalThis.fetch, control: string, service: string, action: string, args: Record<string, string | number>): Promise<string | null | undefined> {
  const body = `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${service}">${
    Object.entries(args).map(([key, value]) => `<${key}>${value}</${key}>`).join('')}</u:${action}></s:Body></s:Envelope>`;
  try {
    const response = await fetcher(control, { method: 'POST', headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPAction: `"${service}#${action}"` }, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
    return response.ok ? await response.text() : null;
  } catch { return undefined; }
}

/** The WAN connection service of a router description (or the one `kind` names): its type and absolute control URL. */
export function wanService(xml: string, location: string, kind: RegExp = WAN): { type: string; control: string } | undefined {
  for (const block of xml.split(/<service>/i).slice(1)) {
    const type = /<serviceType>\s*([^<]+?)\s*<\/serviceType>/i.exec(block)?.[1];
    const control = /<controlURL>\s*([^<]+?)\s*<\/controlURL>/i.exec(block)?.[1];
    if (!type || !control || !kind.test(type)) continue;
    const base = /<URLBase>\s*([^<]+?)\s*<\/URLBase>/i.exec(xml)?.[1] ?? location;
    try { return { type, control: new URL(control, base).href }; } catch { return undefined; }
  }
  return undefined;
}

/** Notes one step of the running try and its why – never an address. */
type Step = (step: string, data: Record<string, unknown>) => void;

export class PortMap {
  private readonly deps: PortMapDeps;
  /** How the last written try ended, and how many tries since ended the same. */
  private ended?: string;
  private quiet = 0;
  /** The outside port the router gave last for each port, until it is taken back (UPnP): a renewal asks for it first, so others keep a port that works. */
  private readonly kept = new Map<number, number>();
  private readonly found: FoundRouter;
  constructor(deps: PortMapDeps) { this.deps = deps; this.found = deps.found ?? {}; }

  /** Maps `port` on the router; undefined when no router maps it or its outside address reaches nobody. */
  async map(port: number): Promise<Mapped | undefined> {
    const steps: Array<Record<string, unknown>> = [];
    const step: Step = (name, data) => { steps.push({ step: name, ...data }); };
    try {
      const routers = await this.routers(step);
      const again = await this.known(port, routers, step);
      return again === 'silent' ? (await this.pmp(port, routers, step)) ?? (await this.upnp(port, routers, step)) : again;
    } catch (error) {
      step('failed', { result: 'error', error: String((error as Error)?.name ?? 'Error') }); // the name: a message may hold an address
      return undefined;
    } finally { this.write(steps); }
  }

  /** A try's lines, at info so it explains itself: written for the first try and when its last step differs from the
   *  written one before; else only counted, and the next lines written start with that count (`quiet`). */
  private write(steps: Array<Record<string, unknown>>): void {
    const last = steps.at(-1);
    const ended = `${last?.step} ${last?.result}`;
    if (ended === this.ended) { this.quiet++; return; }
    for (const [index, data] of steps.entries()) this.deps.log().info('port mapping step', index === 0 && this.quiet ? { ...data, quiet: this.quiet } : data);
    this.ended = ended;
    this.quiet = 0;
  }

  /** Where the router is: the system's default gateways; only when it names none, the first host of each LAN subnet. */
  private async routers(step: Step): Promise<string[]> {
    const system = await (this.deps.routes ?? defaultGateways)().catch(() => [] as string[]);
    const found = system.length ? system : guessGateways(this.deps.interfaces?.());
    step('router', { from: system.length ? 'system' : 'guess', count: found.length });
    return found;
  }

  private socket(): Socket {
    const socket = this.deps.udp?.() ?? createSocket('udp4');
    socket.on('error', () => undefined);
    socket.unref?.();
    return socket;
  }

  /** A UDP socket bound in the router's subnet, so SSDP leaves by its interface, not a WSL/Hyper-V one; else a plain one. */
  private async socketFor(local: string | undefined): Promise<{ socket: Socket; ssdp: 'router subnet' | 'default' }> {
    const socket = this.socket();
    if (!local || typeof (socket as Partial<Socket>).bind !== 'function') return { socket, ssdp: 'default' };
    const bound = await new Promise<boolean>((resolve) => {
      socket.once('error', () => resolve(false));
      try { socket.bind(0, local, () => resolve(true)); } catch { resolve(false); }
    });
    if (!bound) { socket.close(); return { socket: this.socket(), ssdp: 'default' }; }
    try { socket.setMulticastInterface(local); } catch { /* the bound address still picks it on most systems */ } return { socket, ssdp: 'router subnet' };
  }

  private async pmp(port: number, routers: string[], step: Step): Promise<Mapped | undefined> {
    const lease = this.deps.lease ?? 3600;
    const op = this.deps.protocol === 'UDP' ? 1 : 2;
    if (!routers.length) step('nat-pmp', { result: 'no gateway' });
    for (const [index, gateway] of routers.entries()) {
      const socket = this.socket();
      try {
        const outside = await ask(socket, gateway, PMP_PORT, pmpRequest(0), (data) => pmpAnswer(data)?.ip) as string | undefined;
        if (!outside) { step('nat-pmp', { gateway: index + 1, result: 'no answer' }); continue; }
        if (unreachableIp(outside)) { step('nat-pmp', { gateway: index + 1, result: 'router behind another NAT' }); return undefined; }
        const mapped = await ask(socket, gateway, PMP_PORT, pmpRequest(op, port, lease), (data) => pmpAnswer(data)?.port !== undefined ? pmpAnswer(data) : undefined) as { port: number; lease: number } | undefined;
        if (!mapped?.port) { step('nat-pmp', { gateway: index + 1, result: 'mapping refused' }); continue; }
        step('nat-pmp', { gateway: index + 1, result: 'mapped' });
        const remove = async () => { const s = this.socket(); try { await ask(s, gateway, PMP_PORT, pmpRequest(op, port, 0), (data) => pmpAnswer(data)); } finally { s.close(); } };
        return { url: `http://${outside}:${mapped.port}`, via: 'nat-pmp', lease: mapped.lease || lease, remove };
      } finally { socket.close(); }
    }
    return undefined;
  }

  /** The service found before, while it still is on a router of this network. Its no stands, but the next try searches again. */
  private async known(port: number, routers: string[], step: Step): Promise<Mapped | undefined | 'silent'> {
    const { service } = this.found;
    if (!service || !routers.includes(hostOf(service.control))) return 'silent';
    const mapped = await this.mapAt(service, port, (data) => step('upnp', { ssdp: 'known', ...data }));
    if (typeof mapped !== 'object') this.found.service = undefined;
    return mapped;
  }

  private async upnp(port: number, routers: string[], step: Step): Promise<Mapped | undefined> {
    const fetcher = this.deps.fetch ?? globalThis.fetch;
    const interfaces = this.deps.interfaces?.() ?? os.networkInterfaces();
    // Any LAN device can answer SSDP: I take a description only from a router address and a control URL on that same host.
    const known = new Set(routers);
    const search = Buffer.from(['M-SEARCH * HTTP/1.1', `HOST: ${SSDP.host}:${SSDP.port}`, 'MAN: "ssdp:discover"', 'MX: 1', 'ST: urn:schemas-upnp-org:device:InternetGatewayDevice:1', '', ''].join('\r\n'));
    const { socket, ssdp } = await this.socketFor(routers[0] ? subnetAddress(routers[0], interfaces) : undefined);
    const say = (data: Record<string, unknown>) => step('upnp', { ssdp, ...data });
    let others = 0;
    let location: string | undefined;
    try {
      // Multicast, and straight to each gateway too; the first answer from a router counts, others are passed over.
      location = await ask(socket, SSDP.host, SSDP.port, search, (data) => {
        const found = /^location:\s*(\S+)/im.exec(data.toString('latin1'))?.[1];
        if (!found) return undefined;
        if (known.has(hostOf(found))) return found;
        others++;
        return undefined;
      }, routers.map((gateway): [string, number] => [gateway, SSDP.port])) as string | undefined;
    } finally { socket.close(); }
    if (!location) { say({ result: others ? 'answers only from devices that are not the router' : 'no answer', others }); return undefined; }
    const host = hostOf(location);
    const description = await fetcher(location, { signal: AbortSignal.timeout(TIMEOUT_MS) }).then((r) => (r.ok ? r.text() : ''), () => '');
    const service = wanService(description, location);
    if (!service || hostOf(service.control) !== host) { say({ result: service ? 'control URL on another host' : 'no WAN service' }); return undefined; }
    const mapped = await this.mapAt(service, port, say);
    if (typeof mapped !== 'object') return undefined;
    this.found.service = service;
    return mapped;
  }

  /** Asks one UPnP service for the port; 'silent': it did not even say its outside address. */
  private async mapAt(service: { type: string; control: string }, port: number, say: (data: Record<string, unknown>) => void): Promise<Mapped | undefined | 'silent'> {
    const fetcher = this.deps.fetch ?? globalThis.fetch;
    const local = localAddressFor(hostOf(service.control), this.deps.interfaces?.() ?? os.networkInterfaces());
    if (!local) { say({ result: 'no address of this PC' }); return undefined; }
    const ipText = await soap(fetcher, service.control, service.type, 'GetExternalIPAddress', {});
    const outside = ipText ? /<NewExternalIPAddress>\s*([\d.]+)\s*</i.exec(ipText)?.[1] : undefined;
    if (!outside) { say({ result: 'no outside address' }); return 'silent'; }
    if (unreachableIp(outside)) { say({ result: 'router behind another NAT' }); return undefined; }
    const lease = this.deps.lease ?? 3600;
    const protocol = this.deps.protocol ?? 'TCP';
    const spares = Array.from({ length: this.deps.spare ?? 0 }, (_, index) => port + (this.deps.spareAt ?? 1) + index).filter((spare) => spare <= 65_535);
    const until = Date.now() + TRIES_MS;
    let open = port;
    let added: string | null | undefined;
    for (open of new Set([this.kept.get(port) ?? port, port, ...spares])) {
      added = await soap(fetcher, service.control, service.type, 'AddPortMapping', {
        NewRemoteHost: '', NewExternalPort: open, NewProtocol: protocol, NewInternalPort: port, NewInternalClient: local, NewEnabled: 1,
        NewPortMappingDescription: this.deps.title ?? 'Autark peer', NewLeaseDuration: lease,
      });
      // Only a no leads on to the next port: a request without an answer may have opened this one all the same.
      if (added !== null || Date.now() > until) break;
    }
    if (typeof added !== 'string') { say({ result: added === null ? 'mapping refused' : 'no answer to the mapping' }); return undefined; }
    say({ result: 'mapped' });
    this.kept.set(port, open);
    const remove = async () => { this.kept.delete(port); await soap(fetcher, service.control, service.type, 'DeletePortMapping', { NewRemoteHost: '', NewExternalPort: open, NewProtocol: protocol }); };
    return { url: `http://${outside}:${open}`, via: 'upnp', lease, remove };
  }
}

/**
 * The peer listener's: a second PC in the same home finds 47812 taken at the router and gets an outside port of its own,
 * clear of those the meeting relay asks for (calls/relay/relay-host.ts: 47815 and the few after it).
 */
export function peerPortMap(deps: PortMapDeps): PortMap { return new PortMap({ spare: 8, spareAt: 20, ...deps }); }

/** The host of an http(s) URL ('' when it is none). */
export function hostOf(url: string): string {
  try { const parsed = new URL(url); return /^https?:$/.test(parsed.protocol) ? parsed.hostname : ''; } catch { return ''; }
}

/**
 * Keeps one port mapped while it is wanted: `start` maps and renews at half the lease (one timer), `stop` removes it.
 * A try that fails is made again on the same timer (the work pace: 1, 2, 4 … at most every 30 minutes) while the port is
 * wanted, the very first one too (23.12.2026, 5.1.7): right after a start the router may refuse once or the network may
 * not be up yet, and a PC that gave up there stayed on the tunnel until its next start. `onChange` hears the public base
 * URL when it changes (undefined after a stop or a failed renewal).
 * What the router holds is kept apart from that URL: after a renewal it did not answer the lease before runs on, and a
 * stop or another port removes that one too. Requests go one after another, so a map() that ends after its stop is
 * removed by that stop, and an old removal never closes what a new start opened.
 */
export class PortKeeper {
  private readonly map: Pick<PortMap, 'map'>;
  private readonly onChange: (url: string | undefined) => void;
  private current?: Mapped;
  /** What the router may still have open for this port, by outside address and port, each until its lease ends (then it may be another's). */
  private readonly held = new Map<string, { mapped: Mapped; until: number }>();
  private queue: Promise<void> = Promise.resolve();
  private port = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private run = 0;
  private misses = 0;

  constructor(map: Pick<PortMap, 'map'>, onChange: (url: string | undefined) => void) {
    this.map = map;
    this.onChange = onChange;
  }

  url(): string | undefined { return this.current?.url; }

  async start(port: number): Promise<void> {
    if (this.port === port && this.current) return;
    const stopped = this.stop();
    const run = this.run; // a stop or another start from here on ends this one
    this.port = port;
    await stopped;
    await this.renew(run);
  }

  /** Asks now instead of at the timer's next turn (this PC may be on another network); the URL stays until the answer. */
  async again(): Promise<void> {
    if (!this.port) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    await this.renew(++this.run);
  }

  private renew(run: number): Promise<void> {
    return this.inTurn(async () => {
      if (run !== this.run) return;
      const mapped = await this.map.map(this.port).catch(() => undefined);
      if (mapped) this.held.set(mapped.url, { mapped, until: mapped.until ?? Date.now() + mapped.lease * 1000 });
      if (run !== this.run) return; // the stop that came meanwhile has the next turn and removes it
      const before = this.current?.url;
      this.current = mapped;
      if (mapped?.url !== before) this.onChange(mapped?.url);
      if (run !== this.run) return; // onChange may stop it
      this.misses = mapped ? 0 : this.misses + 1;
      const wait = mapped ? Math.max(60, mapped.lease / 2) * 1000 : againIn(this.misses, PACE.work);
      this.timer = setTimeout(() => { this.timer = undefined; void this.renew(run); }, wait);
      (this.timer as { unref?: () => void }).unref?.();
    });
  }

  private inTurn(work: () => Promise<void>): Promise<void> {
    this.queue = this.queue.then(work).catch(() => undefined);
    return this.queue;
  }

  async stop(): Promise<void> {
    this.run++;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    const said = this.current;
    this.current = undefined;
    this.port = 0;
    this.misses = 0;
    const removed = this.inTurn(async () => {
      const open = [...this.held.values()].filter(({ until }) => until > Date.now());
      this.held.clear();
      await Promise.all(open.map(({ mapped }) => mapped.remove().catch(() => undefined)));
    });
    if (said) this.onChange(undefined);
    await removed;
  }
}
