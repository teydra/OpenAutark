// Whether a live voice's sound really comes out on this device. The provider and the runtime only know that the voice spoke; the
// page can see more: the output takes samples from the connection all the time, also while the voice is silent or no packet
// comes, so a count that stands still means nothing plays the voice – as does an audio element that failed or was paused.
// It does not see a phone that swallows the sound further down (another speaker, volume 0): the phone says that itself.
// Owns: the look at one connection's playback, when it counts as still, and the pace of the repairs. Never: the repair itself
// or who is told (the leg, media-leg.ts; a mouth, mouth-leg.ts).

import type { LegAudio, LegPeer } from './media-leg.ts';

/** How often it looks. */
export const LOOK_MS = 2_000;
/** Looks in a row without a new sample before the sound counts as still. Looks, not time: a page that slept has not looked. */
const STILL_LOOKS = 2;
/** A repair gets this many looks to show, then the next one comes; every second repair doubles it, up to MAX_LOOKS. */
const REPAIR_LOOKS = 2;
const MAX_LOOKS = 16;

/** play: the same element plays the voice anew. element: a fresh element takes over. */
export type Repair = 'play' | 'element';

export interface PlaybackDeps {
  now(): number;
  /** The sound stands still, or plays again after `ms` (`by`: the last repair before it, none: by itself). */
  changed(still: boolean, ms: number, by?: Repair): void;
  repair(step: Repair): void;
}

/** The voice's samples the output has taken so far; undefined: this browser does not say. */
async function taken(pc: LegPeer): Promise<number | undefined> {
  let sum: number | undefined;
  (await pc.getStats?.())?.forEach((one) => {
    if (one.type === 'inbound-rtp' && one.kind === 'audio' && typeof one.totalSamplesReceived === 'number') sum = (sum ?? 0) + one.totalSamplesReceived;
  });
  return sum;
}

export class PlaybackWatch {
  private readonly deps: PlaybackDeps;
  private lookedAt = 0;
  private movedAt = 0;
  private samples: number | undefined;
  private looks = 0;
  private still = false;
  private repairs = 0;
  private repairAt = 0;

  constructor(deps: PlaybackDeps) {
    this.deps = deps;
  }

  /** At every meter tick while the voice should be heard; looks once per LOOK_MS. */
  tick(pc: LegPeer, audio: LegAudio): void {
    const now = this.deps.now();
    if (now - this.lookedAt < LOOK_MS) return;
    this.lookedAt = now;
    this.movedAt ||= now;
    void taken(pc).catch(() => undefined).then((samples) => this.judge(samples, !!audio.error || audio.paused === true, now));
  }

  private judge(samples: number | undefined, dead: boolean, now: number): void {
    const moved = !dead && (samples === undefined || samples !== this.samples);
    this.samples = samples;
    if (moved) {
      if (this.still) this.deps.changed(false, now - this.movedAt, this.repairs ? step(this.repairs - 1) : undefined);
      this.still = false;
      this.looks = this.repairs = this.repairAt = 0;
      this.movedAt = now;
      return;
    }
    this.looks++;
    if (!this.still) {
      if (!dead && this.looks < STILL_LOOKS) return;
      this.still = true;
      this.repairAt = this.looks;
      this.deps.changed(true, now - this.movedAt);
    }
    if (this.looks < this.repairAt) return;
    this.repairAt = this.looks + Math.min(MAX_LOOKS, REPAIR_LOOKS * 2 ** Math.floor(this.repairs / 2));
    this.deps.repair(step(this.repairs++));
  }
}

/** The gentler repair first, then in turn. */
function step(index: number): Repair {
  return index % 2 ? 'element' : 'play';
}
