// The lock on this device's key and the right to write the notes beside it come and go together (My ID, 24.12.2026): with the lock a
// note that cannot be written waits, and before the lock goes it is tried once more (notes.ts `hold`, `rest`).
// Owns: that order, and what a press hears when the lock is not to be had. Never: the lock itself (store.ts), how another process is
// asked for it (hand-over.ts), when this one takes it or lets go (service.ts).

import { WorkforceError } from '../../shared/errors.ts';
import type { HandOver } from './hand-over.ts';
import type { Notes } from './notes.ts';
import type { Speaker } from './speaker.ts';
import type { PersonStore } from './store.ts';

type How = Parameters<PersonStore['speak']>[0];

export class Holder {
  readonly #store: PersonStore;
  readonly #notes: Notes;
  readonly #handOver: HandOver;

  constructor(store: PersonStore, notes: Notes, handOver: HandOver) { this.#store = store; this.#notes = notes; this.#handOver = handOver; }

  async speak(how: How): ReturnType<PersonStore['speak']> {
    const speaker = await this.#store.speak(how);
    if (typeof speaker !== 'string') this.#notes.hold();
    return speaker;
  }

  /** For a press. `wait`: asks another process of this PC for the lock and tries again for some seconds. */
  async take({ anew = false, waits = false, wait = false }): Promise<Speaker> {
    const speaker = await this.#handOver.take(() => this.speak({ anew, waits }), wait);
    if (typeof speaker !== 'string') {
      try { if (anew || this.#store.look().is !== 'left') return speaker; } catch (error) { this.release(speaker); throw error; }
      this.release(speaker);
      throw new WorkforceError('conflict', 'This device is in no My ID.');
    }
    if (speaker === 'busy') throw new WorkforceError('conflict', 'Another window of Autark on this PC holds your My ID. Open it there.');
    throw new WorkforceError('unavailable', 'The key of this device cannot be opened right now.');
  }

  release(speaker: Speaker | undefined): void {
    if (!speaker) return;
    this.#notes.rest();
    speaker.release();
  }
}
