// The microphone of a call on this device, kept live (7.1.33): lib/live-microphone.ts opens one that gives no sound again by
// itself, and this file tells the rest of the call what follows from it: which microphone is in use now (`opened`; `listed`: in
// call-sound.ts callMicrophone, of which the recorder takes its copy) and whether it stays silent although it
// was opened again (call-sound.ts microphoneSilent, which the screens read through call-phase.ts). It can be closed at any
// moment, also while the microphone still opens: that one is then closed as soon as it is there and is never in use.
// Owns: one call's microphone from its opening to its close. Never: what becomes of the blocks, or the words on the screen.

import { liveMicrophone, type LiveMicrophone } from '../../lib/live-microphone.ts';
import type { Microphone, SampleListener } from '../../lib/microphone.ts';
import { microphoneChanged, microphoneGives, microphoneIn } from './call-sound.ts';

export interface MicrophoneUses {
  /** Each microphone that is in use from here on, the first and every later one. */
  opened?(mic: Microphone): void;
  /** It stands in call-sound.ts callMicrophone while it is in use. */
  listed?: true;
}

export class CallMicrophone {
  private readonly onSamples: SampleListener;
  private readonly openOne: (onSamples: SampleListener) => Promise<Microphone>;
  private readonly uses: MicrophoneUses;
  private live: LiveMicrophone | null = null;
  private inUse: Microphone | null = null;
  private closed = false;

  constructor(onSamples: SampleListener, openOne: (onSamples: SampleListener) => Promise<Microphone>, uses: MicrophoneUses = {}) {
    this.onSamples = onSamples;
    this.openOne = openOne;
    this.uses = uses;
  }

  /** Opens it; the first opening's error is the caller's. */
  async open(): Promise<void> {
    const live = await liveMicrophone(this.onSamples, this.openOne, {
      source: (mic) => { if (!mic) microphoneChanged(); this.use(mic); }, // the next one may be another, with other people at it
      deaf: (deaf) => { if (!this.closed) microphoneGives(this, !deaf); },
    });
    if (this.closed) live.close(); // hung up while it opened
    else this.live = live;
  }

  /** Another one is asked for, once open() is through: the one in use closes first. */
  again(): void { this.live?.again(); }

  close(): void {
    if (!this.closed) microphoneChanged();
    this.use(null);
    this.closed = true;
    this.live?.close();
    this.live = null;
    microphoneGives(this, true);
  }

  private use(mic: Microphone | null): void {
    if (this.closed) return;
    if (this.uses.listed) { microphoneIn(this.inUse?.stream, false); microphoneIn(mic?.stream, true); }
    this.inUse = mic;
    if (mic) this.uses.opened?.(mic);
  }
}
