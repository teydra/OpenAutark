// The requests of new devices ("My ID", joining) on the connection to the meeting server: `ask` goes to one device that `find` named,
// then `say` runs both ways until an `end`. The server knows two devices and an id, the words are sealed (person/join/sealed.ts).
// The numbers of the server (services/remote-relay/src/asks.ts): 2 typed requests per device, 64 words a side, 5 minutes.
// Owns: which exchange an id belongs to, and that all of them end with the connection. Never: opens a word, or counts what a
// stranger may do (person/join/desk.ts does: a server that was broken into does not keep its own numbers).

import { Talk } from './talk.ts';
import type { Knock } from './relay-shapes.ts';

type Frame = Record<string, unknown>;
export interface AskEar { ask?(knock: Knock): void; full?(): void }

const CODE = /^[a-z_]{1,20}$/;
const FINGERPRINT = /^[0-9a-f]{64}$/;
const MAX_ID = 64;
const MAX_WORD = 15_000;
/** Far more than an honest server ever has open for one device (2 typed requests, some scanned ones, 8 of its own). */
const MOST = 32;

const idOf = (value: unknown): string | number | undefined =>
  (typeof value === 'string' && value.length > 0 && value.length <= MAX_ID) || Number.isSafeInteger(value) ? value as string | number : undefined;

export class RelayAsks {
  readonly #send: (frame: Frame) => void;
  readonly #hear: AskEar;
  readonly #talks = new Map<string | number, Talk>();

  constructor(send: (frame: Frame) => void, hear: AskEar) {
    this.#send = send;
    this.#hear = hear;
  }

  /** The exchange the server opened for a request of this device. Called with the very frame: the first word may follow at once. */
  opened(id: unknown): void { const own = idOf(id); if (own !== undefined) this.#talk(own); }
  talk(id: unknown): Talk | undefined { const own = idOf(id); return own === undefined ? undefined : this.#talks.get(own); }

  /** `ask`, `say`, `end` or `full` from the server. */
  frame(frame: Frame): void {
    if (frame.t === 'full') { this.#hear.full?.(); return; }
    const id = idOf(frame.id);
    if (id === undefined) return;
    if (frame.t === 'ask') { this.#asked(id, frame); return; }
    const talk = this.#talks.get(id);
    if (frame.t === 'say' && typeof frame.c === 'string' && frame.c.length <= MAX_WORD) talk?.came(frame.c);
    if (frame.t !== 'end') return;
    this.#talks.delete(id);
    talk?.ended(typeof frame.code === 'string' && CODE.test(frame.code) ? frame.code : undefined);
  }

  /** The connection ended, and every exchange with it. */
  dropped(): void {
    const talks = [...this.#talks.values()];
    this.#talks.clear();
    for (const talk of talks) talk.ended('unavailable');
  }

  #asked(id: string | number, { from, scanned, e, c }: Frame): void {
    if (this.#talks.has(id)) return;
    const fits = typeof from === 'string' && FINGERPRINT.test(from) && typeof e === 'string' && e.length <= 64 && typeof c === 'string' && c.length <= MAX_WORD;
    if (!fits || !this.#hear.ask || this.#talks.size >= MOST) { this.#send({ t: 'end', id, code: 'unavailable' }); return; }
    this.#hear.ask({ talk: this.#talk(id), scanned: scanned === true || scanned === 1, e, c });
  }

  #talk(id: string | number): Talk {
    const talk = new Talk({
      say: (c) => this.#send({ t: 'say', id, c }),
      end: (code) => { this.#talks.delete(id); this.#send({ t: 'end', id, ...(code ? { code } : {}) }); },
    });
    this.#talks.set(id, talk);
    return talk;
  }
}
