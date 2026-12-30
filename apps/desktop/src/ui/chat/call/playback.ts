// Whether a live voice's sound really comes out on this device. The provider and the runtime only know that the voice spoke; the
// page can see more: the output takes samples from the connection all the time, also while the voice is silent or no packet
// comes, so a count that stands still means nothing plays the voice. An audio element that failed or was paused says so itself,
// and is restarted at once: Android drops a player whose output it takes away (a call's new sound mode), and nobody else brings
// it back (10.1.56). The leg's own stops never look like that: it lets go of the voice in the same step, and looks no more.
// It does not see a phone that swallows the sound further down (another speaker, volume 0): the phone says that itself.
// It also keeps when there was sound last, for the runtime, which alone knows that the voice spoke (ARRIVAL): a player that
// gives none, or silence from the provider, leaves the samples running and only their energy stands still.
// Owns: the look at one connection's playback, when it counts as still, and the pace of the repairs. Never: the repair itself
// or who is told (the leg, media-leg.ts; a mouth, mouth-leg.ts).

import type { LegAudio, LegPeer } from './leg-peer.ts';

/** How often it looks. */
export const LOOK_MS = 2_000;
/** After a repair it looks this often for LOOK_MS, so that "heard again" is told when it is true. */
export const SOON_MS = 250;
/** Looks in a row without a new sample before the sound counts as still. Looks, not time: a page that slept has not looked. */
const STILL_LOOKS = 2;
/** A repair of a still sound gets this long to show; every second one doubles it. A player that breaks again: SOON_MS, each doubles it. */
const REPAIR_MS = 4_000;
const MAX_REPAIR_MS = 32_000;

/** The energy between two counts (WebRTC's totalAudioEnergy, at full volume) that is a voice and not a hiss. */
const LOUD = 1e-5;
/** Below it the energy says nothing: the browser counts it after the volume (measured in Chrome 159, 22.12.2026). */
const MIN_VOLUME = 0.05;

/** play: the same element plays the voice anew. element: a fresh element takes over. */
export type Repair = 'play' | 'element';

export interface PlaybackDeps {
  now(): number;
  /** The voice should be heard now, over this connection on this element. A count takes its time: the call may have ended, been cut or got a new connection meanwhile. */
  plays(pc: LegPeer, audio: LegAudio): boolean;
  /** The sound stands still (`why`: what the player said, or 'still': no new sample), or plays again after `ms` (`by`: the last repair before it, none: by itself). */
  changed(still: boolean, ms: number, why?: string, by?: Repair): void;
  repair(step: Repair): void;
  /** A failed or paused player gets this long to come back by itself before it counts (none: it counts at once). For an owner that lets go instead of repairing. */
  patience?: number;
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
  private movedAt = 0;
  /** The newest count to compare with; null: none since the last forget(). */
  private samples: number | undefined | null = null;
  private pc: LegPeer | null = null;
  private tickedAt = 0;
  private brokenAt = 0;
  /** Counts asked for, and the newest one that came or was forgotten: that one and older ones say nothing of now. */
  private asked = 0;
  private used = 0;
  private looks = 0;
  private still = false;
  private repairs = 0;
  private repairedAt = 0;
  private energy = 0;
  /** When the voice last had sound here; undefined: none yet, or this browser does not count it. */
  private soundAt: number | undefined;

  constructor(deps: PlaybackDeps) {
    this.deps = deps;
  }

  /** At every meter tick: a broken player is seen at once, the samples are looked at once per LOOK_MS. */
  tick(pc: LegPeer | null, audio: LegAudio | null): void {
    if (!pc || !audio || !this.deps.plays(pc, audio)) return this.forget();
    if (pc !== this.pc) this.forget();
    this.pc = pc;
    const now = this.deps.now();
    const before = this.tickedAt || now;
    this.tickedAt = now;
    this.movedAt ||= now;
    const why = broken(audio);
    if (!why) this.brokenAt = 0;
    else {
      this.forget();
      this.brokenAt ||= now;
      if (now - this.brokenAt < (this.deps.patience ?? 0)) return;
      if (!this.still) this.movedAt = Math.max(this.movedAt, before); // it played until then
      if (this.repair(why, now)) this.look(pc, audio, now);
      return;
    }
    const soon = this.still && now - this.repairedAt <= LOOK_MS;
    if (now - this.lookedAt >= (soon ? SOON_MS : LOOK_MS)) this.look(pc, audio, now);
  }

  /**
   * The player broke or was restarted, the sound was cut, or the connection is a new one: no count asked for until now says
   * whether it plays from here on. The next one is only what the one after it is compared with.
   */
  private forget(): void {
    this.used = this.asked;
    this.samples = null;
    this.looks = 0;
    this.lookedAt = 0;
  }

  private look(pc: LegPeer, audio: LegAudio, now: number): void {
    this.lookedAt = now;
    void this.count(pc, audio, now).then((counted) => {
      if (!counted || this.judge(counted.samples, now)) return;
      this.forget();
      this.look(pc, audio, now);
    });
  }

  /** What the output took since the count before; undefined: this one says nothing of now, or is the first to compare with. */
  private async count(pc: LegPeer, audio: LegAudio, now: number): Promise<Counted | undefined> {
    const nth = ++this.asked;
    const counted = await taken(pc);
    if (nth <= this.used) return undefined;
    this.used = nth;
    if (this.samples === null) {
      this.samples = counted.samples;
      this.energy = counted.energy ?? this.energy;
      return undefined;
    }
    if (!this.deps.plays(pc, audio) || broken(audio)) return undefined; // the next tick sees what is now
    this.sound(counted.energy, audio, now);
    return counted;
  }

  /** How long ago the voice last had sound here; undefined: not known, or it stands still and the runtime was told. */
  async arrived(pc: LegPeer, audio: LegAudio): Promise<number | undefined> {
    await this.count(pc, audio, this.deps.now());
    return this.soundAt === undefined || this.still || broken(audio) || (audio.volume ?? 1) < MIN_VOLUME ? undefined : this.deps.now() - this.soundAt;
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

  /** false: it was restarted just now. */
  private judge(samples: number | undefined, now: number): boolean {
    const moved = samples === undefined || samples !== this.samples;
    this.samples = samples;
    if (moved) {
      if (this.still) this.deps.changed(false, now - this.movedAt, undefined, this.repairs ? step(this.repairs - 1) : undefined);
      this.still = false;
      this.looks = 0;
      this.movedAt = now;
      if (now - this.repairedAt >= LOOK_MS) this.repairs = 0; // it holds; one that breaks again right away is restarted ever more rarely
      return true;
    }
    return !((++this.looks >= STILL_LOOKS || this.still) && this.repair('still', now));
  }

  /** Told once, repaired at its pace; false: the last repair still has its time. */
  private repair(why: string, now: number): boolean {
    if (!this.still) {
      this.still = true;
      this.deps.changed(true, now - this.movedAt, why);
    }
    const pace = why === 'still' ? REPAIR_MS * 2 ** Math.floor((this.repairs - 1) / 2) : SOON_MS * 2 ** (this.repairs - 1);
    if (this.repairs && now - this.repairedAt < Math.min(MAX_REPAIR_MS, pace)) return false;
    this.repairedAt = now;
    this.deps.repair(step(this.repairs++));
    return true;
  }
}

/** What the player says of itself, for the log: it failed (with the browser's reason) or was paused; undefined: it plays. */
function broken(audio: LegAudio): string | undefined {
  if (audio.error) {
    const { code, message } = audio.error as { code?: unknown; message?: unknown };
    return ['error', code, message].filter(Boolean).join(' ');
  }
  return audio.paused === true ? 'paused' : undefined;
}

/** The gentler repair first, then in turn. */
function step(index: number): Repair {
  return index % 2 ? 'element' : 'play';
}
