// What the links to other PCs carry: per PC and day the time and the bytes of each way (straight, WebRTC, the meeting
// server's tunnel), and for the tunnel the bytes by kind. The server gives each device a day's budget (rendezvous/
// phone-traffic.ts RELAY_DAY_BUDGET), and on 23.12.2026 one link between two PCs used it up in 24 minutes without a line
// saying with what: phones were counted, PCs were not. Each frame counts under the kind of its call, an answer under its
// question's – in both directions, as it stands on the wire. One log line when a link that ran through the tunnel ends, one
// per day (UTC, as the server counts) and one at shutdown for the running day, which starts with what it takes to know when
// the tunnel can go: how many PCs still needed it, and for how many bytes (the phones' line: rendezvous/phone-traffic.ts).
// Owns: these counts (in memory) and their lines. Never: keeps or logs a name, a path, an address or any content.

import type { Logger } from '../contracts.ts';
import type { Device } from '../../shared/model/devices.ts';

type Way = NonNullable<Device['via']>;
/** `late`: answers nobody waited for any more (their call had passed its deadline) – sent for nothing. */
export type TrafficKind = 'records' | 'live' | 'stored' | 'data' | 'home' | 'browser' | 'folders' | 'tools' | 'late' | 'rest';
export interface Bytes { out: number; in: number }
export type Kinds = Partial<Record<TrafficKind, Bytes>>;
export interface PcTraffic { deviceId: string; ways: Partial<Record<Way, Bytes & { ms: number }>>; tunnel: Kinds }
/** Counts one frame of a link: its kind, its bytes, and whether this PC sent it. */
export type CountFrame = (kind: TrafficKind, bytes: number, sent: boolean) => void;

const DAY_MS = 86_400_000;
const FILES: Record<string, TrafficKind> = { blob: 'stored', home: 'home', browser: 'browser' };

/** The kind a call between two PCs belongs to. */
export function trafficKind(method: string, params: unknown): TrafficKind {
  const body = (typeof params === 'object' && params !== null ? params : {}) as { op?: unknown };
  if (method === 'sync.file') return FILES[String(body.op)] ?? 'data';
  if (method === 'sync.folder') return 'folders';
  if (method === 'feed.changed' && ('runs' in body || 'position' in body)) return 'live';
  if (method.startsWith('feed.') || method.startsWith('sync.')) return 'records';
  if (method === 'tools.call' || method.startsWith('files.') || /^(computer|browser|side|pane)\./.test(method)) return 'tools';
  return 'rest';
}

function add(kinds: Kinds, kind: TrafficKind, bytes: number, sent: boolean): void {
  (kinds[kind] ??= { out: 0, in: 0 })[sent ? 'out' : 'in'] += bytes;
}

/** An open link: its way (a link keeps it for life), and up to when its time is counted. */
interface Open { deviceId: string; way: Way; at: number }

export class LinkTraffic {
  private readonly log: Logger;
  private readonly now: () => number;
  private readonly pcs = new Map<string, PcTraffic>();
  private readonly open = new Set<Open>();
  private day: number;

  constructor(log: Logger, now: () => number = Date.now) {
    this.log = log;
    this.now = now;
    this.day = Math.floor(now() / DAY_MS);
  }

  /** The counter of one link to `deviceId`; `way`: the route it came over, once it is that PC's link. */
  link(deviceId: string, channel: { onClose(listener: () => void): void }, way: () => Way | undefined): CountFrame {
    const since = this.now();
    const kinds: Kinds = {};
    let link: Open | undefined;
    channel.onClose(() => {
      if (!link) return;
      this.roll();
      this.settle(link);
      this.open.delete(link);
      if (link.way === 'tunnel') this.log.info('tunnel link ended', { deviceId, ms: this.now() - since, kinds });
    });
    return (kind, bytes, sent) => {
      const by = link?.way ?? way();
      if (!by) return;
      this.roll();
      if (!link) this.open.add(link = { deviceId, way: by, at: Math.max(since, this.day * DAY_MS) });
      const pc = this.of(deviceId);
      this.way(pc, by)[sent ? 'out' : 'in'] += bytes;
      if (by === 'tunnel') for (const row of [kinds, pc.tunnel]) add(row, kind, bytes, sent);
    };
  }

  /** Every PC a link ran to today. */
  today(): PcTraffic[] {
    this.roll();
    for (const link of this.open) this.settle(link);
    return [...this.pcs.values()];
  }

  /** Shutdown: the running day's line. */
  flush(): void { this.report(this.today()); }

  private of(deviceId: string): PcTraffic {
    let pc = this.pcs.get(deviceId);
    if (!pc) this.pcs.set(deviceId, pc = { deviceId, ways: {}, tunnel: {} });
    return pc;
  }

  private way(pc: PcTraffic, way: Way): Bytes & { ms: number } { return pc.ways[way] ??= { ms: 0, out: 0, in: 0 }; }

  /** A link's time up to `at` goes to its PC's count. */
  private settle(link: Open, at = this.now()): void {
    if (at > link.at) this.way(this.of(link.deviceId), link.way).ms += at - link.at;
    link.at = at;
  }

  private roll(): void {
    const day = Math.floor(this.now() / DAY_MS);
    if (day === this.day) return;
    if (day > this.day) for (const link of this.open) this.settle(link, (this.day + 1) * DAY_MS); // up to its midnight
    this.report([...this.pcs.values()]);
    this.pcs.clear();
    this.day = day;
    for (const link of this.open) link.at = day * DAY_MS;
  }

  private report(pcs: PcTraffic[]): void {
    if (!pcs.length) return;
    const ways = pcs.flatMap((pc) => pc.ways.tunnel ?? []);
    const tunnel = { pcs: ways.length, bytes: ways.reduce((sum, way) => sum + way.out + way.in, 0) };
    this.log.info('link traffic', { day: new Date(this.day * DAY_MS).toISOString().slice(0, 10), linked: pcs.length, tunnel, pcs });
  }
}
