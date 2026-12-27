// The microphone the people of a call hear: the one chosen for calls on this device (audio-devices.ts), swapped while the
// call runs when another is picked. The new one is open and in use before the old one closes, so nobody hears a gap. One that
// cannot be opened gives way to the default and is forgotten, as the agents' leg does (media-leg.ts); when the default does
// not open either, the microphone itself is refused, and the choice stays; picked again, it is tried again. One that ends by
// itself (unplugged, or the system's default changed under it) is opened again after a moment, and after each later change of
// the devices while none opens.
// Owns: that microphone of one circle (people-call.ts). Never: the connections it goes out on (people-audio.ts) or mute.

import { effect } from '@preact/signals';
import { openMicrophone, type Microphone } from '../../lib/microphone.ts';
import { chosenAudio, inputConstraints, microphonePicks, rememberAudio } from './audio-devices.ts';
import { microphoneIn } from './call-sound.ts';
import { GONE_FOR_MS, whenEnded } from './gone-devices.ts';

export type OpenMicrophone = (constraints: MediaTrackConstraints) => Promise<Microphone>;

export class ChosenMicrophone {
  private readonly swap: (stream: MediaStream) => Promise<void>;
  private readonly opener: OpenMicrophone;
  private readonly backMs: number;
  /** The open one ended by itself. */
  private ended = false;
  private unwatch?: () => void;
  private mic?: Microphone;
  /** The choice it was opened with, or tried with. */
  private used?: string;
  /** The pick (microphonePicks) for which none opened; undefined: the last try brought one. */
  private refused?: number;
  private busy = false;
  private closed = false;
  private off?: () => void;

  /** `swap`: puts another stream where the first one went; the old one closes after it. `backMs`: how long an ended one has
   *  to come back, longer than leaveGoneDevices takes to go back to the default for a chosen one that stays gone. */
  constructor(swap: (stream: MediaStream) => Promise<void>, opener: OpenMicrophone = (constraints) => openMicrophone(undefined, { constraints }), backMs = 2 * GONE_FOR_MS) {
    this.swap = swap;
    this.opener = opener;
    this.backMs = backMs;
  }

  /** Opens it, once; a rejection: there is none for now, and the next pick tries again. */
  async open(): Promise<MediaStream> {
    this.busy = true;
    try {
      const first = await this.chosen();
      this.take(first);
      return first.stream;
    } finally {
      this.busy = false;
      // once the caller has the first stream: a pick made meanwhile goes through swap like any other
      setTimeout(() => { if (!this.closed) this.off = effect(() => { void chosenAudio.value; void microphonePicks.value; void this.follow(); }); }, 0);
    }
  }

  close(): void {
    this.closed = true;
    this.off?.();
    this.unwatch?.();
    microphoneIn(this.mic?.stream, false);
    this.mic?.close();
    this.mic = undefined;
  }

  /** Another one is chosen than the one tried last, or that one was refused and picked again: permission or the device may be back. */
  private behind(): boolean {
    return this.ended || this.used !== chosenAudio.peek().input || (this.refused !== undefined && this.refused !== microphonePicks.peek());
  }

  /** Goes on to the choice as it stands, one swap at a time, until both are the same. */
  private async follow(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      while (!this.closed && this.behind()) {
        const next = await this.chosen().catch(() => undefined);
        if (!next) continue; // neither opens: the old one goes on until the next pick
        if (!this.closed) await this.swap(next.stream);
        this.take(next);
      }
    } finally { this.busy = false; }
  }

  private take(next: Microphone): void {
    if (this.closed) { next.close(); return; }
    const old = this.mic;
    this.mic = next;
    this.ended = false; // whatever ended before, this one is open
    microphoneIn(next.stream, true);
    this.unwatch?.();
    this.unwatch = whenEnded(next.stream, () => {
      if (this.closed || this.mic !== next) return;
      this.ended = true;
      void this.follow();
    }, this.backMs);
    if (!old) return;
    microphoneIn(old.stream, false);
    old.close();
  }

  private async chosen(): Promise<Microphone> {
    const input = chosenAudio.peek().input;
    this.used = input;
    this.ended = false;
    this.refused = microphonePicks.peek(); // until one is open
    let mic: Microphone;
    try { mic = await this.opener(inputConstraints(input)); } catch (error) {
      if (!input) throw error;
      mic = await this.opener(inputConstraints(undefined));
      this.used = undefined;
      if (chosenAudio.peek().input === input) rememberAudio({ input: undefined });
    }
    this.refused = undefined;
    return mic;
  }
}
