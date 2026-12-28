// Who speaks for this device's key when two processes of Autark run on this PC ("My ID"): the one that wants the lock for a press
// puts a file beside it, and the one that holds it lets go when it can. Nobody signs because another process says so.
// Owns: that file, the waiting on both sides, and a tap's head start. Never: the lock itself (store.ts), what either of them does then (service.ts).

import fs from 'node:fs';
import type { Clock } from '../contracts.ts';
import type { Timers } from '../devices/mesh.ts';

/** How often the holder looks whether another process of this PC wants the lock, and how long that one waits for it. */
const WANTED_MS = 1_000;
const HAND_OVER_MS = 8_000;
const HEAD_START_MS = 5_000;

export class HandOver {
  readonly #file: string;
  readonly #clock: Clock;
  readonly #timers: Timers;
  #watch: ReturnType<Timers['set']> | undefined;
  #taking: { wake?: () => void } | undefined;
  readonly #held = new Set<symbol>();

  constructor(file: string, clock: Clock, timers: Timers) { this.#file = file; this.#clock = clock; this.#timers = timers; }

  /** Takes the lock with `speak`; `wait`: asks its holder for it and tries again for some seconds. */
  async take<T>(speak: () => Promise<T | 'busy'>, wait: boolean): Promise<T | 'busy'> {
    const until = this.#clock.now() + HAND_OVER_MS;
    const turn: { wake?: () => void } = this.#taking = {};
    try {
      let taken = await speak();
      while (taken === 'busy' && wait && this.#taking === turn && this.#clock.now() < until) {
        try { fs.writeFileSync(this.#file, ''); } catch { /* the next round */ }
        await new Promise<void>((resolve) => {
          const timer = this.#timers.set(resolve, WANTED_MS / 4);
          turn.wake = () => { this.#timers.clear(timer); resolve(); };
        });
        if (this.#taking !== turn) break;
        delete turn.wake;
        taken = await speak();
      }
      return taken;
    } finally { if (this.#taking === turn) this.#taking = undefined; }
  }

  /** Give a tap a short head start over a voluntary change of speaker. Never delay a removal. */
  hold(): () => void {
    const id = Symbol();
    this.#held.add(id);
    const timer = this.#timers.set(() => { this.#held.delete(id); }, HEAD_START_MS);
    return () => { this.#held.delete(id); this.#timers.clear(timer); };
  }

  /** While this process holds the lock: `go`, once another one wants it and this one `can` let go. */
  watch(can: () => boolean, go: () => void): void {
    this.stop();
    this.#watch = this.#timers.set(() => {
      this.#watch = undefined;
      if (!fs.existsSync(this.#file) || this.#held.size || !can()) { this.watch(can, go); return; }
      try { fs.rmSync(this.#file, { force: true }); } catch { /* next time */ }
      go();
    }, WANTED_MS);
  }

  stop(): void {
    this.#taking?.wake?.();
    this.#taking = undefined;
    if (this.#watch !== undefined) this.#timers.clear(this.#watch);
    this.#watch = undefined;
  }
}
