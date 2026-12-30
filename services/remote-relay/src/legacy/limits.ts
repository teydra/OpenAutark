// Limits of the part that serves apps before 0.3.77-beta.6 (relay.ts here): the ones of the direct-only server
// (../limits.ts) and those of tunnels, slow lane, media logins and waiting requests.
// Goes with this folder once no app from before is in use.
import { DEFAULT_LIMITS as DIRECT_LIMITS, limitsFromEnv as directLimitsFromEnv, type Limits as DirectLimits } from '../limits.ts';

export { Bucket, KeyedBuckets, Recent, sourceOf, wideOf } from '../limits.ts';

interface TunnelLimits {
  maxTunnelsPerConnection: number;
  /** Tunnel bytes per second per connection (burst = 8 s worth). */
  bytesPerSecond: number;
  /** Above this, a sender waits until the receiver's send buffer drained (flow control). */
  lowBufferedBytes: number;
  /** A sender that waited this long for a receiver: that tunnel closes as too slow. */
  stallMs: number;
  /**
   * Tunnel bytes one device key, and also one client source, may send through this server per UTC day (18.11.2026:
   * the server is a meeting point first – a tunnel is the rare fallback, so it gets a daily budget, not a flat rate). Past
   * it the tunnels go on in the slow lane (slow-lane.ts, 23.12.2026).
   */
  tunnelBytesPerDay: number;
  /** Tunnel bytes of all devices together per UTC day: the cost ceiling (meeting and direct links go on above it). */
  tunnelBytesPerDayTotal: number;
  /** The slow lane: what one device past its budget (or the devices of one address past its budget) sends per second at most. */
  slowBytesPerSecond: number;
  /** What all devices in the slow lane send per second together: times 86,400 the most the lane takes of the day's total. */
  slowBytesPerSecondTotal: number;
  /** What a quiet device in the slow lane saves up, so that an opened chat goes out at once. */
  slowBurstBytes: number;
  /** What waits here for its turn in the slow lane, of all devices together. One may fill a quarter of what is still free; above it the server stops reading from it. */
  slowHeldBytes: number;
  /** Logins for the media relay (turn.ts) one device key, and also one client source, may get per UTC day. */
  turnPerDay: number;
  /** Those logins for all devices together per UTC day: what bounds the relay's bill. */
  turnPerDayTotal: number;
  /** How long a request to join stays open. */
  askMs: number;
}

export type Limits = DirectLimits & TunnelLimits;

const TUNNEL_LIMITS: TunnelLimits = {
  maxTunnelsPerConnection: 32,
  bytesPerSecond: 512 * 1024,
  lowBufferedBytes: 1024 * 1024,
  stallMs: 20_000,
  tunnelBytesPerDay: 256 * 1024 * 1024,
  tunnelBytesPerDayTotal: 10 * 1024 * 1024 * 1024,
  slowBytesPerSecond: 16_000,
  slowBytesPerSecondTotal: 24_000, // 2.07 GB a day, under a fifth of the total
  slowBurstBytes: 512 * 1024,
  slowHeldBytes: 64 * 1024 * 1024, // 12.8 MiB for one device alone: a PC with a file piece (1.4 MB) under way to each of several others still gets its messages out
  turnPerDay: 30,
  turnPerDayTotal: 200,
  askMs: 300_000,
};

export const DEFAULT_LIMITS: Limits = { ...DIRECT_LIMITS, ...TUNNEL_LIMITS };

const ENV: Record<keyof TunnelLimits, string> = {
  maxTunnelsPerConnection: 'RELAY_MAX_TUNNELS',
  bytesPerSecond: 'RELAY_BYTES_PER_SECOND',
  lowBufferedBytes: 'RELAY_LOW_BUFFERED_BYTES',
  stallMs: 'RELAY_STALL_MS',
  tunnelBytesPerDay: 'RELAY_TUNNEL_BYTES_PER_DAY',
  tunnelBytesPerDayTotal: 'RELAY_TUNNEL_BYTES_PER_DAY_TOTAL',
  slowBytesPerSecond: 'RELAY_SLOW_BYTES_PER_SECOND',
  slowBytesPerSecondTotal: 'RELAY_SLOW_BYTES_PER_SECOND_TOTAL',
  slowBurstBytes: 'RELAY_SLOW_BURST_BYTES',
  slowHeldBytes: 'RELAY_SLOW_HELD_BYTES',
  turnPerDay: 'RELAY_TURN_PER_DAY',
  turnPerDayTotal: 'RELAY_TURN_PER_DAY_TOTAL',
  askMs: 'RELAY_ASK_MS',
};

/** Defaults with positive integer overrides from the environment (invalid values are ignored). */
export function limitsFromEnv(env: Record<string, string | undefined>): Limits {
  const out: Limits = { ...directLimitsFromEnv(env), ...TUNNEL_LIMITS };
  for (const name of Object.keys(ENV) as Array<keyof TunnelLimits>) {
    const value = Number(env[ENV[name]]);
    if (Number.isInteger(value) && value > 0) out[name] = value;
  }
  return out;
}

/** Tunnels on unless the environment says RELAY_TUNNELS=off (the emergency stop: meeting and direct links go on). */
export function tunnelsFromEnv(env: Record<string, string | undefined>): boolean {
  return (env.RELAY_TUNNELS ?? '').trim().toLowerCase() !== 'off';
}

/** An amount (bytes, logins) per key within the current UTC day; a new day starts every count at 0. Bounded: a flood of keys clears it, but never the total ('*'). */
export class DayCounter {
  private readonly counts = new Map<string, number>();
  private day = '';
  private readonly now: () => number;

  constructor(now: () => number) { this.now = now; }

  private roll(): void {
    const day = new Date(this.now()).toISOString().slice(0, 10);
    if (day !== this.day) { this.day = day; this.counts.clear(); }
  }

  get(key: string): number { this.roll(); return this.counts.get(key) ?? 0; }

  add(key: string, amount: number): number {
    this.roll();
    if (this.counts.size > 100_000 && !this.counts.has(key)) { const total = this.get('*'); this.counts.clear(); this.counts.set('*', total); }
    const next = (this.counts.get(key) ?? 0) + amount;
    this.counts.set(key, next);
    return next;
  }
}
