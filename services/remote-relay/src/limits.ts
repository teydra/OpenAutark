// Workforce remote relay: rate limits and their defaults (overridable by environment variables,
// see README.md).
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
  maxPendingPairs: number;
  pairTimeoutMs: number;
  /** Control frames per second per connection (burst = 3 s worth). */
  controlPerSecond: number;
  findsPerMinute: number;
  pairsPerMinute: number;
  /** Introduction offers one device may receive per minute. */
  pairsInPerMinute: number;
  /** Close a connection whose replies accumulate beyond this plus 1 MiB. */
  maxBufferedBytes: number;
  pingIntervalMs: number;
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
  /** Simultaneous introductions to one device answering a person number. */
  asksPerDevice: number;
  /** Requests to join one address may send per minute. */
  asksPerMinute: number;
  /** Rings for locked iPhones (apns.ts): what one device or address may ask per minute, and what one iPhone may get. */
  ringsPerMinute: number;
  ringsPerTokenPerMinute: number;
  /** Of these, how many may name a token Apple calls dead: Apple slows or cuts a sender with many of them, for everyone. */
  ringsGonePerMinute: number;
}

export const DEFAULT_LIMITS: Limits = {
  maxConnections: 1000,
  maxPerIp: 40, // 5.1.9: each company on each device holds one, and a home has one address (3 PCs with 3 companies and 3 phones: 18)
  registrationsPerMinute: 30,
  helloTimeoutMs: 10_000,
  maxPendingPairs: 8,
  pairTimeoutMs: 75_000,
  controlPerSecond: 20,
  findsPerMinute: 10,
  pairsPerMinute: 30,
  pairsInPerMinute: 60,
  maxBufferedBytes: 16 * 1024 * 1024,
  pingIntervalMs: 30_000,
  numbersPerHour: 5,
  numbersPerDayTotal: 2000,
  numberCommandsPerMinute: 30,
  missesPerHour: 30,
  maxNamed: 8,
  maxNamedPerAddress: 4,
  asksPerDevice: 2,
  asksPerMinute: 30,
  ringsPerMinute: 30,
  ringsPerTokenPerMinute: 10,
  ringsGonePerMinute: 5,
};

const ENV: Record<keyof Limits, string> = {
  maxConnections: 'RELAY_MAX_CONNECTIONS',
  maxPerIp: 'RELAY_MAX_PER_IP',
  registrationsPerMinute: 'RELAY_REGISTRATIONS_PER_MINUTE',
  helloTimeoutMs: 'RELAY_HELLO_TIMEOUT_MS',
  maxPendingPairs: 'RELAY_MAX_PENDING_PAIRS',
  pairTimeoutMs: 'RELAY_PAIR_TIMEOUT_MS',
  controlPerSecond: 'RELAY_CONTROL_PER_SECOND',
  findsPerMinute: 'RELAY_FINDS_PER_MINUTE',
  pairsPerMinute: 'RELAY_PAIRS_PER_MINUTE',
  pairsInPerMinute: 'RELAY_PAIRS_IN_PER_MINUTE',
  maxBufferedBytes: 'RELAY_MAX_BUFFERED_BYTES',
  pingIntervalMs: 'RELAY_PING_INTERVAL_MS',
  numbersPerHour: 'RELAY_NUMBERS_PER_HOUR',
  numbersPerDayTotal: 'RELAY_NUMBERS_PER_DAY_TOTAL',
  numberCommandsPerMinute: 'RELAY_NUMBER_COMMANDS_PER_MINUTE',
  missesPerHour: 'RELAY_MISSES_PER_HOUR',
  maxNamed: 'RELAY_MAX_NAMED',
  maxNamedPerAddress: 'RELAY_MAX_NAMED_PER_ADDRESS',
  asksPerDevice: 'RELAY_ASKS_PER_DEVICE',
  asksPerMinute: 'RELAY_ASKS_PER_MINUTE',
  ringsPerMinute: 'RELAY_RINGS_PER_MINUTE',
  ringsPerTokenPerMinute: 'RELAY_RINGS_PER_TOKEN_PER_MINUTE',
  ringsGonePerMinute: 'RELAY_RINGS_GONE_PER_MINUTE',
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
