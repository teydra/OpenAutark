// The one chain (ways.ts) for ways that may be slow but alive – a socket to one of a PC's addresses (Einfach-Runde 2,
// point 6, 30.11.2026: a PC opened all its addresses at once, and every loser was a "handshake failed" line on the
// other side): the first way starts at once, the next one when the one before failed or after `staggerMs` without an
// answer (the earlier one keeps going: a slow tailnet still wins over a dead Wi-Fi address). The first answer wins; ways
// not started yet never start, and an answer that comes after the winner goes to `drop` (a socket is closed). This is
// "Happy Eyeballs" (RFC 8305) on the same Way shape and the same NoWay as tryWays.
// Owns: starting the ways in that order and handing late answers back. Never: orders the ways (the caller puts the
// likeliest first), retries a way, or limits one (each way has its own timeout).

import { NoWay, type Miss, type Way, type WaysResult } from './ways.ts';

export interface StaggerOptions<T> {
  /** How long a way runs alone before the next one starts too. */
  staggerMs: number;
  /** An answer that came after the winner (a socket that opened late): closed here, never used. */
  drop?(value: T): void;
}

/** Starts `ways` one after another (see the header); the first answer wins. Throws NoWay when none answers. */
export function staggerWays<T>(ways: readonly Way<T>[], options: StaggerOptions<T>): Promise<WaysResult<T>> {
  return new Promise((resolve, reject) => {
    const control = new AbortController(); // the losers still on their way hear that a way won
    const misses: Miss[] = [];
    let next = 0;
    let running = 0;
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const start = (): void => {
      if (timer) clearTimeout(timer);
      timer = undefined;
      while (!done && next < ways.length) {
        const way = ways[next++];
        const skipped = way.skip?.();
        if (skipped !== undefined) { misses.push({ way: way.name, skipped }); continue; }
        running++;
        Promise.resolve().then(() => way.run(control.signal)).then(
          (value) => {
            running--;
            if (done) { options.drop?.(value); return; }
            done = true;
            if (timer) clearTimeout(timer);
            control.abort();
            resolve({ value, by: way.name, misses: [...misses] });
          },
          (error: unknown) => {
            running--;
            if (done) return;
            misses.push({ way: way.name, error });
            start(); // a way that failed hands over at once
          },
        );
        if (next < ways.length) timer = setTimeout(start, options.staggerMs);
        return;
      }
      if (!done && running === 0) { done = true; reject(new NoWay(misses)); }
    };
    start();
  });
}
