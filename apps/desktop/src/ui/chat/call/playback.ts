// Whether a live voice's sound really comes out on this device. The provider and the runtime only know that the voice spoke; the
// page can see more: the output takes samples from the connection all the time, also while the voice is silent or no packet
// comes, so a count that stands still means nothing plays the voice – as does an audio element that failed or was paused.
// A player that failed or was paused is first played again at once, untold: Android drops one whose output it takes away (a call's
// new sound mode), and nobody else brings it back (10.1.56). Only what that does not bring back is still.
// It does not see a phone that swallows the sound further down (another speaker, volume 0): the phone says that itself.
// It also keeps when there was sound last, for the runtime, which alone knows that the voice spoke (ARRIVAL): a player that
// gives none, or silence from the provider, leaves the samples running and only their energy stands still.
// Owns: the look at one connection's playback, when it counts as still, and the pace of the repairs. Never: the repair itself
// or who is told (the leg, media-leg.ts; a mouth, mouth-leg.ts).

import type { LegAudio, LegPeer } from './leg-peer.ts';

/** How often it looks. */
export const LOOK_MS = 2_000;
/** So long between two tries to play a failed or paused player again at once. */
const RESUME_MS = 500;
/** Looks in a row without a new sample before the sound counts as still. Looks, not time: a page that slept has not looked. */
const STILL_LOOKS = 2;
/** A repair gets this many looks to show, then the next one comes; every second repair doubles it, up to MAX_LOOKS. */
const REPAIR_LOOKS = 2;
const MAX_LOOKS = 16;

/** The energy between two counts (WebRTC's totalAudioEnergy, at full volume) that is a voice and not a hiss. */
const LOUD = 1e-5;
/** Below it the energy says nothing: the browser counts it after the volume (measured in Chrome 159, 22.12.2026). */
const MIN_VOLUME = 0.05;

/** play: the same element plays the voice anew. element: a fresh element takes over. */
export type Repair = 'play' | 'element';

export interface PlaybackDeps {
  now(): number;
  /** The sound stands still, or plays again after `ms` (`by`: the last repair before it, none: by itself). */
  changed(still: boolean, ms: number, by?: Repair): void;
  repair(step: Repair): void;
  /** The voice was heard here for the first time, so this browser does count its sound: arrived() has an answer from now on. Said once. */
  counts?(): void;
}

interface Counted { samples?: number; energy?: number }

/** The voice's samples the output has taken so far, and their energy; what this browser does not say is missing. */
async function taken(pc: LegPeer): Promise<Counted> {
  const sum: Counted = {};
  try {
    (await pc.getStats?.())?.forEach((one) => {
      if (one.type !== 'inbound-rtp' || one.kind !== 'audio') return;
      if (typeof one.totalSamplesReceived === 'number') sum.samples = (sum.samples ?? 0) + one.totalSamplesReceived;
      if (typeof one.totalAudioEnergy === 'number') sum.energy = (sum.energy ?? 0) + one.totalAudioEnergy;
    });
  } catch { /* a closed connection */ }
  return sum;
}

export class PlaybackWatch {
  private readonly deps: PlaybackDeps;
  private lookedAt = 0;
  private resumedAt = 0;
  private movedAt = 0;
  private samples: number | undefined;
  private looks = 0;
  private still = false;
  private repairs = 0;
  private repairAt = 0;
  private energy = 0;
  /** When the voice last had sound here; undefined: none yet, or this browser does not count it. */
  private soundAt: number | undefined;

  constructor(deps: PlaybackDeps) {
    this.deps = deps;
  }

  /** At every meter tick while the voice should be heard: a dead player is seen at once, the samples are looked at once per LOOK_MS. */
  tick(pc: LegPeer, audio: LegAudio): void {
    const now = this.deps.now();
    if (!this.still && dead(audio) && now - this.resumedAt >= RESUME_MS) {
      this.resumedAt = now;
      this.deps.repair('play');
    }
    if (now - this.lookedAt < LOOK_MS) return;
    this.lookedAt = now;
    this.movedAt ||= now;
    void taken(pc).then((counted) => {
      this.sound(counted.energy, audio, now);
      this.judge(counted.samples, dead(audio), now);
    });
  }

  /** How long ago the voice last had sound here; undefined: not known, or it stands still and the runtime was told. */
  async arrived(pc: LegPeer, audio: LegAudio): Promise<number | undefined> {
    this.sound((await taken(pc)).energy, audio, this.deps.now());
    return this.soundAt === undefined || this.still || (audio.volume ?? 1) < MIN_VOLUME ? undefined : this.deps.now() - this.soundAt;
  }

  private sound(energy: number | undefined, audio: LegAudio, now: number): void {
    if (energy === undefined) return;
    if (energy < this.energy) this.energy = 0; // a renewed connection counts anew
    if (energy - this.energy > LOUD * (audio.volume ?? 1) ** 2) {
      if (this.soundAt === undefined) this.deps.counts?.();
      this.soundAt = now;
    }
    this.energy = energy;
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

/** What the player says of itself: it failed or was paused. */
function dead(audio: LegAudio): boolean {
  return !!audio.error || audio.paused === true;
}

/** The gentler repair first, then in turn. */
function step(index: number): Repair {
  return index % 2 ? 'element' : 'play';
}
