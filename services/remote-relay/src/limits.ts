// Workforce remote relay: rate limits and their defaults (overridable by environment variables,
// see README.md). A token bucket refills on use (no timers); `spend` tells the caller how long to
// pause a sender that ran out (the relay pauses reading its socket instead of dropping data).
// Limits count per device key AND per client source (sourceOf: the IPv4 address, or the /64 of an
// IPv6 address) – keys are free to make, so a key alone limits nothing.
// Owns: the limit numbers, the source key and the bucket arithmetic. Never: sockets or state
// beyond one bucket.

export interface Limits {
  maxConnections: number;
  maxPerIp: number;
  /** Registrations (new device sessions) one client source may make per minute. */
  registrationsPerMinute: number;
  helloTimeoutMs: number;
  maxTunnelsPerConnection: number;
  maxPendingPairs: number;
  pairTimeoutMs: number;
  /** Control frames per second per connection (burst = 3 s worth). */
  controlPerSecond: number;
  findsPerMinute: number;
  pairsPerMinute: number;
  /** Pairing messages one device may receive per minute. */
  pairsInPerMinute: number;
  /** Tunnel bytes per second per connection (burst = 8 s worth). */
  bytesPerSecond: number;
  /** Above this, a sender waits until the receiver's send buffer drained (flow control). */
  lowBufferedBytes: number;
  /** A sender that waited this long for a receiver: that tunnel closes as too slow. */
  stallMs: number;
  /** A receiver whose send buffer exceeds this is too slow: its tunnel closes at once. */
  maxBufferedBytes: number;
  pingIntervalMs: number;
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
  /** New numbers of people (numbers.ts) one address may take per hour; here and below an IPv6 /56 is one address. */
  numbersPerHour: number;
  /** New numbers for everybody together per UTC day: a number is never freed, so this bounds how fast they can be used up. */
  numbersPerDayTotal: number;
  /** Number commands ("take", "have") one address may send per minute: each one has signatures to check. */
  numberCommandsPerMinute: number;
  /** Searches for a person's number that nobody answered: with this many within an hour an address rests for an hour. */
  missesPerHour: number;
  /** Devices named for a person's number, and how many of them behind one address. */
  maxNamed: number;
  maxNamedPerAddress: number;
  /** Requests to join (asks.ts) one device holds through this server at a time, scanned ones not counted. */
  asksPerDevice: number;
  /** Requests to join one address may send per minute. */
  asksPerMinute: number;
  /** How long a request to join stays open. */
  askMs: number;
}

export const DEFAULT_LIMITS: Limits = {
  maxConnections: 1000,
  maxPerIp: 40, // 5.1.9: each company on each device holds one, and a home has one address (3 PCs with 3 companies and 3 phones: 18)
  registrationsPerMinute: 30,
  helloTimeoutMs: 10_000,
  maxTunnelsPerConnection: 32,
  maxPendingPairs: 8,
  pairTimeoutMs: 75_000,
  controlPerSecond: 20,
  findsPerMinute: 10,
  pairsPerMinute: 30,
  pairsInPerMinute: 60,
  bytesPerSecond: 512 * 1024,
  lowBufferedBytes: 1024 * 1024,
  stallMs: 20_000,
  maxBufferedBytes: 16 * 1024 * 1024,
  pingIntervalMs: 30_000,
  tunnelBytesPerDay: 256 * 1024 * 1024,
  tunnelBytesPerDayTotal: 10 * 1024 * 1024 * 1024,
  slowBytesPerSecond: 16_000,
  slowBytesPerSecondTotal: 24_000, // 2.07 GB a day, under a fifth of the total
  slowBurstBytes: 512 * 1024,
  slowHeldBytes: 64 * 1024 * 1024, // 12.8 MiB for one device alone: a PC with a file piece (1.4 MB) under way to each of several others still gets its messages out
  turnPerDay: 30,
  turnPerDayTotal: 200,
  numbersPerHour: 5,
  numbersPerDayTotal: 2000,
  numberCommandsPerMinute: 30,
  missesPerHour: 30,
  maxNamed: 8,
  maxNamedPerAddress: 4,
  asksPerDevice: 2,
  asksPerMinute: 30,
  askMs: 300_000,
};

const ENV: Record<keyof Limits, string> = {
  maxConnections: 'RELAY_MAX_CONNECTIONS',
  maxPerIp: 'RELAY_MAX_PER_IP',
  registrationsPerMinute: 'RELAY_REGISTRATIONS_PER_MINUTE',
  helloTimeoutMs: 'RELAY_HELLO_TIMEOUT_MS',
  maxTunnelsPerConnection: 'RELAY_MAX_TUNNELS',
  maxPendingPairs: 'RELAY_MAX_PENDING_PAIRS',
  pairTimeoutMs: 'RELAY_PAIR_TIMEOUT_MS',
  controlPerSecond: 'RELAY_CONTROL_PER_SECOND',
  findsPerMinute: 'RELAY_FINDS_PER_MINUTE',
  pairsPerMinute: 'RELAY_PAIRS_PER_MINUTE',
  pairsInPerMinute: 'RELAY_PAIRS_IN_PER_MINUTE',
  bytesPerSecond: 'RELAY_BYTES_PER_SECOND',
  lowBufferedBytes: 'RELAY_LOW_BUFFERED_BYTES',
  stallMs: 'RELAY_STALL_MS',
  maxBufferedBytes: 'RELAY_MAX_BUFFERED_BYTES',
  pingIntervalMs: 'RELAY_PING_INTERVAL_MS',
  tunnelBytesPerDay: 'RELAY_TUNNEL_BYTES_PER_DAY',
  tunnelBytesPerDayTotal: 'RELAY_TUNNEL_BYTES_PER_DAY_TOTAL',
  slowBytesPerSecond: 'RELAY_SLOW_BYTES_PER_SECOND',
  slowBytesPerSecondTotal: 'RELAY_SLOW_BYTES_PER_SECOND_TOTAL',
  slowBurstBytes: 'RELAY_SLOW_BURST_BYTES',
  slowHeldBytes: 'RELAY_SLOW_HELD_BYTES',
  turnPerDay: 'RELAY_TURN_PER_DAY',
  turnPerDayTotal: 'RELAY_TURN_PER_DAY_TOTAL',
  numbersPerHour: 'RELAY_NUMBERS_PER_HOUR',
  numbersPerDayTotal: 'RELAY_NUMBERS_PER_DAY_TOTAL',
  numberCommandsPerMinute: 'RELAY_NUMBER_COMMANDS_PER_MINUTE',
  missesPerHour: 'RELAY_MISSES_PER_HOUR',
  maxNamed: 'RELAY_MAX_NAMED',
  maxNamedPerAddress: 'RELAY_MAX_NAMED_PER_ADDRESS',
  asksPerDevice: 'RELAY_ASKS_PER_DEVICE',
  asksPerMinute: 'RELAY_ASKS_PER_MINUTE',
  askMs: 'RELAY_ASK_MS',
};

/** Defaults with positive integer overrides from the environment (invalid values are ignored). */
export function limitsFromEnv(env: Record<string, string | undefined>): Limits {
  const out: Limits = { ...DEFAULT_LIMITS };
  for (const name of Object.keys(ENV) as Array<keyof Limits>) {
    const value = Number(env[ENV[name]]);
    if (Number.isInteger(value) && value > 0) out[name] = value;
  }
  return out;
}

/**
 * The key per-address limits count under: an IPv4 address as is (IPv4-mapped IPv6 unwrapped), an
 * IPv6 address as its /64 (one customer line usually gets a whole /64, so single addresses are free).
 */
export function sourceOf(address: string): string {
  const plain = address.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '').replace(/%.*$/, '').toLowerCase().slice(0, 64);
  if (!plain.includes(':')) return plain;
  const [head, tail] = plain.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return `${groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, '') || '0').join(':')}::/64`;
}

/**
 * The key the limits on people's numbers count under (numbers.ts): an IPv4 address as is, an IPv6 address as its /56,
 * because a home line often gets all 256 blocks of /64 in one.
 */
export function wideOf(address: string): string {
  const source = sourceOf(address);
  if (!source.endsWith('::/64')) return source;
  const groups = source.slice(0, -'::/64'.length).split(':');
  return `${groups.slice(0, 3).join(':')}:${(groups[3] ?? '0').padStart(4, '0').slice(0, 2)}00::/56`;
}

/**
 * What happened under a key within the last `spanMs`, to the moment. In memory only, and forgotten once it is older. A
 * flood of keys pushes out the oldest one, never all of them: whoever has that many addresses gains nothing by it.
 */
export class Recent {
  private readonly times = new Map<string, number[]>();
  private readonly spanMs: number;
  private readonly now: () => number;
  private readonly maxKeys: number;

  constructor(spanMs: number, now: () => number, maxKeys = 20_000) {
    this.spanMs = spanMs;
    this.now = now;
    this.maxKeys = maxKeys;
  }

  private live(key: string): number[] {
    const all = this.times.get(key);
    if (!all) return [];
    const live = all.filter((at) => at > this.now() - this.spanMs);
    if (!live.length) this.times.delete(key); else if (live.length !== all.length) this.times.set(key, live);
    return live;
  }

  /** How long until `key` is below `limit` again, in ms (0: it is). */
  wait(key: string, limit: number): number {
    const live = this.live(key);
    return live.length < limit ? 0 : Math.max(1, live[live.length - limit] + this.spanMs - this.now());
  }

  /** Counts one more under `key`; the answer takes exactly this one back. */
  add(key: string): () => void {
    const at = this.now();
    const live = [...this.live(key), at];
    this.times.delete(key); // to the end: the first key of the map is the one that was quiet the longest
    this.times.set(key, live);
    if (this.times.size > this.maxKeys) this.times.delete(this.times.keys().next().value!);
    return () => {
      const list = this.times.get(key);
      const index = list ? list.lastIndexOf(at) : -1;
      if (index < 0) return;
      list!.splice(index, 1);
      if (!list!.length) this.times.delete(key);
    };
  }

  /** Forgets what is over, so an address does not stay in memory only because nobody asked again. */
  sweep(): void { for (const key of [...this.times.keys()]) this.live(key); }

  get size(): number { return this.times.size; }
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

/** Token bucket: `rate` tokens per second, at most `burst`; refilled lazily from the clock. */
export class Bucket {
  private tokens: number;
  private at: number;
  private readonly rate: number;
  private readonly burst: number;
  private readonly now: () => number;

  constructor(rate: number, burst: number, now: () => number) {
    this.rate = rate;
    this.burst = burst;
    this.tokens = burst;
    this.now = now;
    this.at = now();
  }

  private refill(): void {
    const now = this.now();
    this.tokens = Math.min(this.burst, this.tokens + ((now - this.at) / 1000) * this.rate);
    this.at = now;
  }

  /** Takes `cost` tokens if there are enough; false otherwise (nothing taken). */
  take(cost = 1): boolean {
    this.refill();
    if (this.tokens < cost) return false;
    this.tokens -= cost;
    return true;
  }

  /** Takes `cost` even into debt; returns how long the caller should wait before more (0 = none). */
  spend(cost: number): number {
    this.refill();
    this.tokens -= cost;
    return this.tokens >= 0 ? 0 : Math.ceil((-this.tokens / this.rate) * 1000);
  }
}

/** Per-minute buckets keyed by a string (a device key or a client source), forgotten when the map grows too big. */
export class KeyedBuckets {
  private readonly buckets = new Map<string, Bucket>();
  private readonly perMinute: number;
  private readonly now: () => number;

  constructor(perMinute: number, now: () => number) {
    this.perMinute = perMinute;
    this.now = now;
  }

  take(key: string): boolean {
    if (this.buckets.size > 10_000) this.buckets.clear(); // bounded memory under a flood of keys
    let bucket = this.buckets.get(key);
    if (!bucket) { bucket = new Bucket(this.perMinute / 60, this.perMinute, this.now); this.buckets.set(key, bucket); }
    return bucket.take();
  }

  /** Takes one token under every key, or none at all (false) when one of them is empty. */
  takeAll(keys: readonly string[]): boolean {
    for (const key of keys) if (!this.peek(key)) return false;
    for (const key of keys) this.take(key);
    return true;
  }

  private peek(key: string): boolean {
    const bucket = this.buckets.get(key);
    if (!bucket) return true;
    if (!bucket.take()) return false;
    bucket.spend(-1); // give the probing token back
    return true;
  }

  forget(key: string): void { this.buckets.delete(key); }
}
