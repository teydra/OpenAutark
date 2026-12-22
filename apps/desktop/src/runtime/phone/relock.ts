// A phone an agent works on although it was found locked (2.1.98, 22.12.2026) is locked again afterwards. While its run goes
// on, this PC gives the phone a life sign every BEAT_MS; at the run's real end the driver tells it so and it locks. The phone
// keeps the deadline itself: without a sign for a minute it locks, whatever happened here – Autark ended, the PC off, the
// network gone (the app: apps/android phoneuse/Relock; over ADB: adb-relock.ts). QUIET_BEATS without a step of the run end
// the signs too: a run that works on elsewhere, or whose end this PC never hears (an agent on a linked PC), leaves no phone open.
// Owns: which run holds which phone here, the life signs, and which run states are an end. Never: reaches a phone itself, or
// decides that one is locked.

import type { Timers } from '../../shared/flow/timers.ts';

/** A run in one of these is really over (run.upserted). */
export const ENDED: ReadonlySet<string> = new Set(['done', 'failed', 'interrupted']);
export const BEAT_MS = 20_000;
/** Life signs after the last step of the run: five minutes. */
export const QUIET_BEATS = 15;

/** One life sign. The phone's answer: true – it is held for the run, false – not (any more); undefined – not reached now, tried again. */
export type Beat = () => Promise<boolean | undefined>;

interface Held { job: string; beat: Beat; left: number; timer?: unknown }

export class HeldPhones {
  private readonly timers: Timers;
  private readonly held = new Map<string, Held>();

  constructor(timers: Timers) { this.timers = timers; }

  /** A step of `job` found this phone locked, or works on it while it is held: the run that stepped last holds it. */
  hold(phone: string, job: string, beat: Beat): void {
    const entry = this.held.get(phone);
    if (entry) { Object.assign(entry, { job, beat, left: QUIET_BEATS }); return; } // its next sign comes when it was due
    const fresh: Held = { job, beat, left: QUIET_BEATS };
    this.held.set(phone, fresh);
    this.next(phone, fresh);
  }

  has(phone: string): boolean { return this.held.has(phone); }

  /** The run is over: the phones it held, which hear it from their driver now. */
  over(job: string): string[] {
    const phones = [...this.held].filter(([, entry]) => entry.job === job).map(([phone]) => phone);
    for (const phone of phones) this.drop(phone);
    return phones;
  }

  /** No more life signs: each phone still held locks by itself within its minute. */
  close(): void { for (const phone of [...this.held.keys()]) this.drop(phone); }

  drop(phone: string): void {
    this.timers.clear(this.held.get(phone)?.timer);
    this.held.delete(phone);
  }

  private next(phone: string, entry: Held): void {
    entry.timer = this.timers.set(() => {
      const left = --entry.left;
      void entry.beat().catch(() => undefined).then((open) => {
        if (this.held.get(phone) !== entry) return;
        // A step that came while the sign was on its way keeps the hold; its own answer counts.
        if (entry.left === left && (open === false || left <= 0)) this.held.delete(phone);
        else this.next(phone, entry);
      });
    }, BEAT_MS);
  }
}
