// How much the meeting relay on a company PC does for whom. Two kinds of limit: what strangers cost before they show a
// login (answers per address and in all), and what a login may use (connections, packets, traffic). Over a limit a packet is
// dropped without a word; sound and pictures adapt to that like to any narrow line.
// Owns: the numbers and their buckets, with memory that does not grow with the number of senders. Never: a decision about
// where a packet goes.

export interface Limits {
  /** Allocations in all; one device has one per connection, way (UDP, TCP) and network interface. */
  allocations: number;
  allocationsPerLogin: number;
  /** Peers and channels of one allocation: the other side's addresses on this relay. */
  peersPerAllocation: number;
  /** Signed requests of one login per second. */
  requestsPerLogin: number;
  /** Bytes per second one login sends in, and all together. What comes in goes out once. */
  loginBytes: number;
  totalBytes: number;
  /** Packets per second, the same way: an empty one is as much work as a full one. */
  packetsPerLogin: number;
  totalPackets: number;
  /** Answers per second to one address without a login, and to all of them. */
  strangerAnswers: number;
  allStrangerAnswers: number;
}

const MBIT = 1_000_000 / 8;
export const LIMITS: Limits = {
  allocations: 4096,
  allocationsPerLogin: 200, // seven connections by four addresses on two or three network interfaces, and room for a second try
  peersPerAllocation: 32,
  requestsPerLogin: 200,
  loginBytes: 16 * MBIT, // a shared screen and a camera to eight people is 17 at most, and they adapt
  totalBytes: 100 * MBIT,
  packetsPerLogin: 3_000, // loginBytes are 1,700 full packets, seven voices 350 small ones; the rest is room for reports and smaller packets
  // Eight people with cameras, all through the relay, are 6,300 a second; that has to pass. An i3-1215U with its cores busy
  // elsewhere manages 6,500 to 7,000: at 10,000 packets of 1200 bytes every meeting on it was a quarter second late, held to
  // this number it was not. So small packets meet this limit, and only big ones totalBytes.
  totalPackets: 6_500,
  strangerAnswers: 40,
  allStrangerAnswers: 2_000,
};

/** Fills with `rate` a second up to `burst`; `has` says whether there is enough, `take` takes it if so. */
export class Bucket {
  private level: number;
  private at: number;
  private readonly rate: number;
  private readonly burst: number;
  constructor(rate: number, burst: number, now: number) { this.rate = rate; this.burst = burst; this.level = burst; this.at = now; }
  has(amount: number, now: number): boolean {
    this.level = Math.min(this.burst, this.level + (Math.max(0, now - this.at) / 1000) * this.rate);
    this.at = now;
    return this.level >= amount;
  }
  take(amount: number, now: number): boolean {
    if (!this.has(amount, now)) return false;
    this.level -= amount;
    return true;
  }
}

/** Senders remembered at once; the oldest is forgotten for a new one. */
const MAX_SENDERS = 4096;

/** Who counts as one sender: an IPv4 address, or the /64 an IPv6 address is in (a provider hands out whole ones). */
export const senderOf = (address: string): string => (address.includes(':') ? address.split('%')[0].split('::')[0].split(':').slice(0, 4).join(':') : address);

/** The answers strangers get. */
export class StrangerLimit {
  private readonly senders = new Map<string, Bucket>();
  private readonly all: Bucket;
  private readonly rate: number;
  constructor(limits: Limits, now: number) {
    this.rate = limits.strangerAnswers;
    this.all = new Bucket(limits.allStrangerAnswers, limits.allStrangerAnswers, now);
  }
  take(address: string, now: number): boolean {
    const key = senderOf(address);
    let own = this.senders.get(key);
    if (!own) {
      if (this.senders.size >= MAX_SENDERS) this.senders.delete(this.senders.keys().next().value!);
      own = new Bucket(this.rate, this.rate * 4, now);
      this.senders.set(key, own);
    }
    return own.take(1, now) && this.all.take(1, now);
  }
  get size(): number { return this.senders.size; }
}
