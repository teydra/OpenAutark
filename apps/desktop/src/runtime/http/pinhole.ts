// The router's IPv6 firewall pinhole for the peer listener (gap b7 G1, 20.12.2026; owner: "is there no way around that
// mobile data problem, so that we can make a direct connection? … must be automatically, not that the user must install
// it"). A phone on mobile data mostly has IPv6 only (its IPv4 sits behind the carrier's NAT), and this PC's global IPv6
// address (pwa/urls.ts globalIpv6) is advertised already – but home routers drop inbound IPv6 by default, so until now
// that address reached only the LAN. The port mapping (http/portmap.ts) covers most homes over IPv4; this is its gap only:
// when it gives no public IPv4 address (DS-Lite, carrier NAT, a router without NAT-PMP/UPnP) and the peer listener is
// open in 'lan' mode with a global IPv6 address, a PortKeeper (the mapping's own)
// keeps one pinhole per advertised global address (at most two): PCP MAP (RFC 6887) from that address to the default
// IPv6 gateway (UDP 5351) first, then UPnP IGDv2 WANIPv6FirewallControl AddPinhole (found by SSDP on the IPv4 router).
// Renewed at half the lease (PCP with the same nonce, UPnP with UpdatePinhole), removed when the listener closes – each
// one still open for that port, also one whose last renewal got no answer.
// Two IPv4-only networks behind carrier NAT still go through the tunnel: punching that needs ICE, which the phone app
// left on purpose (WebRTC removed 02.12.2026). Everything here is best effort; one info line per changed result,
// never with an address in it.
// 22.12.2026: the meeting relay on a company PC (runtime/calls/relay) opens its port the same way while a meeting needs it, UDP and TCP.
// Owns: asking the router to let inbound packets to one port through for this PC's own global IPv6 addresses.
// Never: opens a port but the peer listener's and the meeting relay's, another host's pinhole, or changes this PC's own firewall.

import { createSocket, type Socket } from 'node:dgram';
import { randomBytes } from 'node:crypto';
import type { Logger } from '../contracts.ts';
import { globalIpv6, MAX_IPV6, type InterfacesFn } from '../pwa/urls.ts';
import { defaultGateways, defaultGateways6 } from './gateway.ts';
import { ask, hostOf, PMP_PORT, soap, SSDP, TIMEOUT_MS, wanService, type Mapped } from './portmap.ts';

export interface PinholeDeps {
  log: () => Logger;
  /** Default IPv6 gateways with their scope (gateway.ts defaultGateways6; tests pass a fixed list). */
  routes6?: () => Promise<string[]>;
  /** Default IPv4 gateways, where SSDP looks for the UPnP router (gateway.ts defaultGateways). */
  routes?: () => Promise<string[]>;
  interfaces?: InterfacesFn;
  /** UDP sockets (tests pass fakes). */
  udp?: (family: 'udp4' | 'udp6') => Socket;
  fetch?: typeof globalThis.fetch;
  /** Lease asked for, seconds (default 3600). */
  lease?: number;
  /** What passes (default TCP). */
  protocol?: 'TCP' | 'UDP';
}

/** Their numbers in PCP and UPnP. */
const PROTOCOL = { TCP: 6, UDP: 17 } as const;
const FIREWALL = /urn:schemas-upnp-org:service:WANIPv6FirewallControl:\d/;

/** The 16 bytes of an IPv6 address in text (a %scope dropped). */
export function ip6Bytes(ip: string): Buffer {
  const text = ip.split('%')[0];
  const groups = (part: string | undefined) => (part ? part.split(':') : []);
  const [head, tail] = text.split('::');
  const before = groups(head);
  const after = text.includes('::') ? groups(tail) : [];
  const all = [...before, ...Array<string>(Math.max(0, 8 - before.length - after.length)).fill('0'), ...after];
  const out = Buffer.alloc(16);
  all.slice(0, 8).forEach((group, index) => out.writeUInt16BE(parseInt(group, 16) || 0, index * 2));
  return out;
}

/** A PCP MAP request for inbound packets to `port` at `client` (lifetime 0 removes it); the outside port asked is the same. */
export function pcpRequest(client: string, port: number, lifetime: number, nonce: Buffer, protocol: 'TCP' | 'UDP' = 'TCP'): Buffer {
  const out = Buffer.alloc(60);
  out[0] = 2; out[1] = 1; out.writeUInt32BE(lifetime, 4); ip6Bytes(client).copy(out, 8);
  nonce.copy(out, 24); out[36] = PROTOCOL[protocol]; out.writeUInt16BE(port, 40); out.writeUInt16BE(port, 42);
  return out;
}

/** A PCP MAP answer to `nonce`: the lifetime granted, or the result code of a refusal; undefined for anything else. */
export function pcpAnswer(data: Buffer, nonce: Buffer): { lifetime: number } | { refused: number } | undefined {
  if (data.length < 60 || data[0] !== 2 || data[1] !== 0x81 || !data.subarray(24, 36).equals(nonce)) return undefined;
  return data[3] === 0 ? { lifetime: data.readUInt32BE(4) } : { refused: data[3] };
}

/** One pinhole the router opened: `key` is the way, router, address and port it was asked for, `id` UPnP's number of it. */
interface Hole { via: 'pcp' | 'upnp-pinhole'; key: string; id?: string; port: number; lease: number; until: number; remove(): Promise<void> }

export class Pinhole {
  private readonly deps: PinholeDeps;
  /** PCP nonce per address and port, kept from the first request on: with another one the router refuses to renew, also when only its answer was lost. */
  private readonly nonces = new Map<string, Buffer>();
  /** What the router may still have open, each until its lease ends (then its id may be another's). */
  private open: Hole[] = [];
  private said?: string;
  constructor(deps: PinholeDeps) { this.deps = deps; }

  /** Opens (or renews) the pinholes for `port`; undefined when this PC has no global IPv6 address or no router opens one. */
  async map(port: number): Promise<Mapped | undefined> {
    const addresses = globalIpv6(this.deps.interfaces).slice(0, MAX_IPV6);
    if (!addresses.length) return undefined; // nothing to open: nobody is asked, no line
    this.open = this.open.filter((hole) => hole.until > Date.now());
    const holes: Hole[] = [];
    const results: string[] = [];
    let firewall: Promise<{ type: string; control: string } | undefined> | undefined;
    for (const address of addresses) {
      try {
        const hole = await this.pcp(address, port, results) ?? await this.upnp(address, port, (firewall ??= this.firewall(results)), results);
        if (!hole) continue;
        holes.push(hole);
        this.open = [...this.open.filter((old) => old.key !== hole.key || old.id !== hole.id), hole];
      } catch (error) { results.push(`error ${String((error as Error)?.name ?? 'Error')}`); }
    }
    this.say(holes.length, addresses.length, results);
    if (!holes.length) return undefined;
    return {
      url: `http://[${addresses[0]}]:${port}`, via: holes[0].via, lease: Math.min(...holes.map((hole) => hole.lease)),
      until: Math.max(...this.open.filter((hole) => hole.port === port).map((hole) => hole.until)),
      remove: () => this.close(port),
    };
  }

  /** Removes every pinhole still open for `port`, not only those of the last try. */
  private async close(port: number): Promise<void> {
    const mine = this.open.filter((hole) => hole.port === port && hole.until > Date.now());
    this.open = this.open.filter((hole) => hole.port !== port);
    await Promise.all(mine.map((hole) => hole.remove().catch(() => undefined)));
  }

  private say(open: number, of: number, results: string[]): void {
    const line = `${open}/${of} ${results.join(', ')}`;
    if (line === this.said) return;
    this.said = line;
    this.deps.log().info('ipv6 pinhole', { open, of, results });
  }

  private socket(family: 'udp4' | 'udp6'): Socket {
    const socket = this.deps.udp?.(family) ?? createSocket(family);
    socket.on('error', () => undefined);
    socket.unref?.();
    return socket;
  }

  /** A socket that sends from `address`; undefined when this PC does not have it (any more). */
  private async from(address: string): Promise<Socket | undefined> {
    const socket = this.socket('udp6');
    const bound = await new Promise<boolean>((resolve) => {
      socket.once('error', () => resolve(false));
      try { socket.bind(0, address, () => resolve(true)); } catch { resolve(false); }
    });
    if (bound) return socket;
    socket.close();
    return undefined;
  }

  /** PCP from `address` itself (the router checks the sender), to each default IPv6 gateway. */
  private async pcp(address: string, port: number, results: string[]): Promise<Hole | undefined> {
    const gateways = await (this.deps.routes6 ?? defaultGateways6)().catch(() => [] as string[]);
    if (!gateways.length) { results.push('pcp: no ipv6 gateway'); return undefined; }
    const own = `${address} ${port}`;
    const nonce = this.nonces.get(own) ?? randomBytes(12);
    this.nonces.set(own, nonce);
    const lease = this.deps.lease ?? 3600;
    for (const gateway of gateways) {
      const socket = await this.from(address);
      if (!socket) { results.push('pcp: cannot send from the address'); return undefined; }
      try {
        const answer = await ask(socket, gateway, PMP_PORT, pcpRequest(address, port, lease, nonce, this.deps.protocol), (data) => pcpAnswer(data, nonce)) as ReturnType<typeof pcpAnswer>;
        if (!answer) { results.push('pcp: no answer'); continue; }
        if ('refused' in answer) { results.push(`pcp: refused ${answer.refused}`); continue; }
        results.push('pcp: open');
        const granted = answer.lifetime || lease;
        const remove = async () => {
          const s = await this.from(address);
          try { if (s) await ask(s, gateway, PMP_PORT, pcpRequest(address, port, 0, nonce, this.deps.protocol), (data) => pcpAnswer(data, nonce)); } finally { s?.close(); }
        };
        return { via: 'pcp', key: `pcp ${gateway} ${own}`, port, lease: granted, until: Date.now() + granted * 1000, remove };
      } finally { socket.close(); }
    }
    return undefined;
  }

  /** The router's IPv6 firewall service: SSDP for an IGDv2 router on the IPv4 side, answers only from a gateway. */
  private async firewall(results: string[]): Promise<{ type: string; control: string } | undefined> {
    const routers = await (this.deps.routes ?? defaultGateways)().catch(() => [] as string[]);
    if (!routers.length) { results.push('upnp: no router'); return undefined; }
    const known = new Set(routers);
    const search = Buffer.from(['M-SEARCH * HTTP/1.1', `HOST: ${SSDP.host}:${SSDP.port}`, 'MAN: "ssdp:discover"', 'MX: 1', 'ST: urn:schemas-upnp-org:device:InternetGatewayDevice:2', '', ''].join('\r\n'));
    const socket = this.socket('udp4');
    let location: string | undefined;
    try {
      location = await ask(socket, SSDP.host, SSDP.port, search, (data) => {
        const found = /^location:\s*(\S+)/im.exec(data.toString('latin1'))?.[1];
        return found && known.has(hostOf(found)) ? found : undefined;
      }, routers.map((gateway): [string, number] => [gateway, SSDP.port])) as string | undefined;
    } finally { socket.close(); }
    if (!location) { results.push('upnp: no IGDv2 router'); return undefined; }
    const fetcher = this.deps.fetch ?? globalThis.fetch;
    const description = await fetcher(location, { signal: AbortSignal.timeout(TIMEOUT_MS) }).then((r) => (r.ok ? r.text() : ''), () => '');
    const service = wanService(description, location, FIREWALL);
    if (!service || hostOf(service.control) !== hostOf(location)) { results.push('upnp: no ipv6 firewall service'); return undefined; }
    return service;
  }

  private async upnp(address: string, port: number, found: Promise<{ type: string; control: string } | undefined>, results: string[]): Promise<Hole | undefined> {
    const service = await found;
    if (!service) return undefined;
    const fetcher = this.deps.fetch ?? globalThis.fetch;
    const lease = this.deps.lease ?? 3600;
    const key = `upnp ${service.control} ${address} ${port}`;
    const known = this.open.findLast((hole) => hole.key === key)?.id;
    const renewed = known && await soap(fetcher, service.control, service.type, 'UpdatePinhole', { UniqueID: known, NewLeaseTime: lease });
    const id = renewed ? known : /<UniqueID>\s*(\d+)\s*</i.exec(await soap(fetcher, service.control, service.type, 'AddPinhole', {
      RemoteHost: '', RemotePort: 0, InternalClient: address, InternalPort: port, Protocol: PROTOCOL[this.deps.protocol ?? 'TCP'], LeaseTime: lease,
    }) ?? '')?.[1];
    if (!id) { results.push('upnp: refused'); return undefined; }
    results.push('upnp: open');
    const remove = async () => { await soap(fetcher, service.control, service.type, 'DeletePinhole', { UniqueID: id }); };
    return { via: 'upnp-pinhole', key, id, port, lease, until: Date.now() + lease * 1000, remove };
  }
}
