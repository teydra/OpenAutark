// Who of the people heard in a call speaks now, and how loud a received stream is. The app's window (people-call.ts) and
// the guest page in the browser (meeting/guest-room.ts) read it the same way.
// Owns: these two. Never: reads stores or picks the output.

import { meterLevel, rms } from '../../lib/pcm.ts';
import { guardSpeaker } from './howl.ts';
import { SPEAKER_FLOOR } from './levels.ts';

/** How often levels are read. */
export const METER_MS = 50;

// Who of the people heard is speaking now – the ring on their tile: from the first reading above SPEAKER_FLOOR until
// SPEAKING_HOLD_MS after the last one.
/** A person stays "speaking" this long after their last loud reading: the gaps between words do not flicker. */
export const SPEAKING_HOLD_MS = 200;

type Meter = (() => number) & { close?(): void };
interface Heard { personId: string; read: Meter; loudAt?: number }

export class Speaking {
  private readonly heard = new Map<string, Heard>();

  /** `key`: one received stream (a person may have two). */
  add(key: string, personId: string, read: Meter): void {
    this.remove(key);
    this.heard.set(key, { personId, read });
  }

  remove(key: string): void {
    this.heard.get(key)?.read.close?.();
    this.heard.delete(key);
  }

  get size(): number { return this.heard.size; }

  /** The persons speaking at `now`. */
  at(now: number): Set<string> {
    const speaking = new Set<string>();
    for (const one of this.heard.values()) {
      if (one.read() >= SPEAKER_FLOOR) one.loudAt = now;
      if (one.loudAt !== undefined && now - one.loudAt <= SPEAKING_HOLD_MS) speaking.add(one.personId);
    }
    return speaking;
  }
}

/** The level of a stream through an analyser on `output` (not connected to its speakers: the audio element plays). */
export function analyserMeter(output: AudioContext | null, stream: MediaStream, player?: HTMLAudioElement): Meter | null {
  if (!output) return null;
  try {
    const source = output.createMediaStreamSource(stream);
    const analyser = output.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    const guard = player && guardSpeaker(output, analyser, player, stream);
    const read = () => {
      guard?.read();
      analyser.getFloatTimeDomainData(samples);
      return meterLevel(rms(samples));
    };
    read.close = () => { guard?.clear(); source.disconnect(); };
    return read;
  } catch { return null; }
}
