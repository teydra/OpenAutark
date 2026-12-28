// Whether somebody speaks into this device's microphone right now, for the PC (MIC_LOUD). The PC has their sound from the provider
// up to 0.8 s after they begin, and their first word 0.7 to 3 s after: too late for a line that is about to close
// (runtime/calls/voice/hang-up.ts). While the call's voice is heard here, and a moment after, a loud microphone may be its echo
// and says nothing.
// Owns: that question and how often the answer is told. Never: the meter, the microphone, what follows from it.

/** A voice, no breath and no quiet room, as meterLevel counts (about -45 dB) … */
export const LOUD = 0.3;
/** … and so much over the quietest reading of the last NOISE_MS (10 dB): a fan or a street is there all the time. */
const OVER_NOISE = 0.2;
const NOISE_MS = 3_000;
/** The voice's sound is out of the speaker and back in the microphone after this. */
const ECHO_MS = 200;
/** Whoever goes on speaking is told again after this. */
const AGAIN_MS = 1_000;

export class MicVoice {
  private readings: Array<{ at: number; level: number }> = [];
  private toldAt = -Infinity;

  /** A reading of the microphone (none: muted), `voiceAt`: when the call's voice was last heard here. True: tell that somebody speaks. */
  speaks(level: number | undefined, now: number, voiceAt: number): boolean {
    if (level === undefined) { this.readings = []; return false; } // silence of a muted microphone is no measure for the room
    this.readings = [...this.readings.filter((one) => now - one.at < NOISE_MS), { at: now, level }];
    if (now - voiceAt < ECHO_MS || now - this.toldAt < AGAIN_MS) return false;
    if (level < Math.max(LOUD, OVER_NOISE + Math.min(...this.readings.map((one) => one.level)))) return false;
    this.toldAt = now;
    return true;
  }
}
