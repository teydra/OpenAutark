// Owns: this client's share of discovery, across retries and reconnects. Never: raises a server
// limit or retries a refused search. Other devices can share the same source address.
import { WorkforceError } from '../../../shared/errors.ts';
import type { Timers } from '../../flow/timers.ts';

const STEP = 20_100;
const cancelled = () => new WorkforceError('cancelled', 'Cancelled.');

export class FindPace {
  private readonly now: () => number;
  private readonly timers: Timers;
  private readonly recent: { at: number }[] = [];
  private blockedUntil = 0;

  constructor(now: () => number, timers: Timers) {
    this.now = now;
    this.timers = timers;
  }

  // Seven quick steps, then spread two across the minute: a delivered grant is
  // kept for just a minute after each new piece. Leave the tenth for Cancel.
  private delay(cancel: boolean): number {
    const now = this.now();
    let wait = this.blockedUntil - now;
    if (cancel) return Math.max(wait, (this.recent.at(-10)?.at ?? -Infinity) + STEP * 3 - now);
    for (let n = 7; n <= 9 && n <= this.recent.length; n++)
      wait = Math.max(wait, this.recent.at(-n)!.at + (n - 6) * STEP - now);
    return wait;
  }

  async search<T>(send: () => Promise<T>, signal: AbortSignal, cancel = false): Promise<T> {
    for (;;) {
      if (signal.aborted) throw cancelled();
      const ms = this.delay(cancel);
      if (ms <= 0) break;
      if (cancel || this.blockedUntil > this.now()) throw new WorkforceError('unavailable', 'Too many searches.', {
        details: { code: 'rate_limited', wait: Math.ceil(ms / 1000) },
      });
      await new Promise<void>((resolve, reject) => {
        const abort = () => { this.timers.clear(timer); reject(cancelled()); };
        const timer = this.timers.set(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
        signal.addEventListener('abort', abort, { once: true });
      });
    }
    // Reserve synchronously even for concurrent requests. Count lost replies too,
    // from receipt rather than dispatch to allow for network jitter.
    const stamp = { at: this.now() };
    this.recent.push(stamp);
    if (this.recent.length > 10) this.recent.shift();
    try { return await send(); }
    catch (error) {
      const { code, wait } = (error as { details?: { code?: string; wait?: number } })?.details ?? {};
      if ((code === 'blocked' || code === 'rate_limited') && wait && Number.isFinite(wait))
        this.blockedUntil = Math.max(this.blockedUntil, this.now() + wait * 1000);
      throw error;
    } finally {
      stamp.at = this.now();
      this.recent.sort((a, b) => a.at - b.at);
    }
  }
}
