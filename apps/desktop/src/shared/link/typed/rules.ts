// The numbers of a pairing over the relays (29.12.2026), the same on every device: how many digits, how many tries, how long.
// Also what the two machines (asker.ts, taker.ts) stand on: something that carries messages, and this device's key.
// Owns: these numbers and shapes. Never: a step of the ceremony.

import type { Fresh } from '../crypto.ts';
import type { Timers } from '../../flow/timers.ts';
import type { Verify } from '../../person/keys.ts';
import type { Ask, Take, Word } from '../find/messages.ts';
import type { Meeting } from '../find/roots.ts';

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** Digits the asker shows and the taker types. Android and iPhone hold the same number. */
export const DIGITS = 4;
/** Wrong proofs until a request, a scan or a code is over; both sides count. */
export const TRIES = 3;
export const ASK_EVERY = 10 * SECOND;
/** So long after the first `ask` it also goes out, until somebody answers: whoever lets in may hear the relays only a moment later. */
export const ASK_SOON = [1, 3, 6].map((one) => one * SECOND);
/** A request, from its first `ask` to `done`. */
export const REQUEST_FOR = 5 * MINUTE;
/** A join code stands this long. */
export const CODE_FOR = 30 * MINUTE;
/** `take` goes out at once and again after these, until `point` comes. */
export const TAKE_AGAIN = [4, 12, 30].map((one) => one * SECOND);
/** The taker's side of a take that brought no right `mine` ends this long after its last sign. */
export const TAKE_FOR = 45 * SECOND;
/** Takes the asker looks at side by side, and how long it waits for the next piece of one. */
export const MOST_TAKES = 8;
export const PIECE_WITHIN = 15 * SECOND;
/** No `ask` for this long: the asker has gone, and its request leaves the screen. */
export const ASK_GONE = 30 * SECOND;
/** The talk stays open this long after its last word, so that word can be sent again and get its `got`. */
export const LINGER = 45 * SECOND;

/** How a message came: over the relays, or in the own network. */
export type Lane = 'internet' | 'home';

export const isDigits = (text: string): boolean => text.length === DIGITS && /^[0-9]+$/.test(text);

/** The words of one talk. `say`: true once the other side has the word. */
export interface Line { say(word: Word): Promise<boolean>; close(): void }
/** Where a pairing runs: over the relays, in the home network, or both at once. A word may come twice. */
export interface Carrier {
  /** Under the root the pairing began on. */
  send(body: Ask | Take): void;
  /** `word` gets each word of the talk, `sign` is called for every piece of one. */
  talk(meeting: Meeting, word: (word: Word) => Promise<void>, sign: () => void): Line;
}
/** This device: its public key (base64url) and its signature over a text (base64url). */
export interface Self { key: string; sign(text: string): string | Promise<string> }
export interface Tools { timers: Timers; verify: Verify; fresh: Fresh }
