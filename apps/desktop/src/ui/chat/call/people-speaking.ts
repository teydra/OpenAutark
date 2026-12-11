// Meetings v2 (10.12.2026): who of the people heard is speaking now – the ring on their tile. Each received microphone
// stream has a level reader (media-leg.ts analyserMeter, the same analyser meter as the voice's); a person counts as
// speaking from the first reading above SPEAKER_FLOOR until SPEAKING_HOLD_MS after the last one.
// Owns: the readers and the hold. Never: audio nodes (the reader is given) or what is shown.

import { SPEAKER_FLOOR } from './levels.ts';

/** A person stays "speaking" this long after their last loud reading: the gaps between words do not flicker. */
export const SPEAKING_HOLD_MS = 200;

interface Heard { personId: string; read: () => number; loudAt?: number }

export class Speaking {
  private readonly heard = new Map<string, Heard>();

  /** `key`: one received stream (a person may have two). */
  add(key: string, personId: string, read: () => number): void {
    this.heard.set(key, { personId, read });
  }

  remove(key: string): void { this.heard.delete(key); }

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
