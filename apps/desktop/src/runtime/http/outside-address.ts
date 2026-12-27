// This PC's public IPv4 address, asked of a STUN server (RFC 8489, one binding question over UDP). It is for the one PC
// that cannot learn it at home: its port forward is set by hand, on a router that opens no port when asked
// (http/portmap.ts) and so names no outside address either. The peer listener puts it last in this PC's own addresses,
// with its own port, and the linked PCs hear it in their links (devices/reach.ts). Without such a forward it costs them one
// more address that does not answer.
// The other PCs dial what comes back. So it is asked of the STUN servers in the settings (devices/rendezvous/rtc.ts), never
// of one on the meeting server's host, and only an address the whole internet can reach counts.
// Owns: that question and the address in its answer. Never: opens a port or asks on its own (PortKeeper in http/portmap.ts keeps
// the pace: while the listener is open and the router gives no address, every half hour and on another network).

import { randomBytes } from 'node:crypto';
import { createSocket, type Socket } from 'node:dgram';
import { ATTR, METHOD, build, parse, readAddress } from '../calls/relay/stun.ts';
import type { Logger } from '../contracts.ts';
import { unreachableIp, type Mapped } from './portmap.ts';

export interface OutsideDeps {
  log: () => Logger;
  /** The STUN servers of the settings, `stun:host[:port]` (undefined or none: nobody is asked). */
  stun: () => readonly string[] | undefined;
  /** The meeting server's address as this PC has it. */
  meeting: () => string | undefined;
  /** UDP (tests pass their own). */
  udp?: () => Socket;
}

/** Seconds an answer counts: it is asked again at half of it. */
const LEASE = 3600;
/** When the question goes out (UDP loses packets), and when nobody has answered. */
const SENDS_MS = [0, 500, 1500];
const TIMEOUT_MS = 3000;
const MAX_SERVERS = 4;
const STUN_SERVER = /^stun:([a-z0-9][a-z0-9.-]{0,252})(?::(\d{1,5}))?$/i;

const hostOf = (url: string | undefined): string => { try { return url ? new URL(url).hostname : ''; } catch { return ''; } };

export class OutsideAddress {
  private readonly deps: OutsideDeps;
  private said?: string;

  constructor(deps: OutsideDeps) { this.deps = deps; }

  /** The base URL this port has from outside if the router passes it on (undefined: nobody asked or answered). */
  async map(port: number): Promise<Mapped | undefined> {
    const meeting = hostOf(this.deps.meeting());
    const servers = (this.deps.stun() ?? []).flatMap((entry) => {
      const [, host, at] = STUN_SERVER.exec(entry) ?? [];
      const to = Number(at ?? 3478);
      return host && host.toLowerCase() !== meeting && to > 0 && to < 65_536 ? [{ host, port: to }] : []; // a socket throws at any other port
    }).slice(0, MAX_SERVERS);
    if (!servers.length) return undefined;
    const ip = await this.ask(servers);
    this.say(ip === undefined ? 'no answer' : unreachableIp(ip) ? 'not reachable from outside' : 'found');
    return ip === undefined || unreachableIp(ip) ? undefined : { url: `http://${ip}:${port}`, via: 'stun', lease: LEASE, remove: async () => undefined };
  }

  /** The address the first of them saw the question come from. */
  private ask(servers: ReadonlyArray<{ host: string; port: number }>): Promise<string | undefined> {
    const id = randomBytes(12);
    const question = build('request', METHOD.binding, id, []);
    return new Promise((resolve) => {
      const socket = (this.deps.udp ?? (() => createSocket('udp4')))();
      const timers: Array<ReturnType<typeof setTimeout>> = [];
      const done = (ip?: string) => {
        for (const timer of timers.splice(0)) clearTimeout(timer);
        try { socket.close(); } catch { /* closed already */ }
        resolve(ip);
      };
      socket.on('error', () => done());
      socket.on('message', (data) => {
        const answer = parse(data);
        if (answer?.kind !== 'success' || answer.method !== METHOD.binding || !answer.id.equals(id)) return;
        const value = answer.attrs.get(ATTR.mapped);
        const seen = value && readAddress(value, id);
        if (seen?.family === 4) done(seen.ip);
      });
      const send = () => { for (const { host, port } of servers) socket.send(question, port, host, () => undefined); };
      for (const wait of SENDS_MS) timers.push(setTimeout(send, wait));
      timers.push(setTimeout(done, TIMEOUT_MS));
    });
  }

  /** One info line whenever it ends otherwise than the time before, without an address in it. */
  private say(result: string): void {
    if (result === this.said) return;
    this.said = result;
    this.deps.log().info('own outside address', { result });
  }
}
