// The sealed words of one exchange between a new device and one that is already in (My ID, joining; talk.ts carries them).
// - The first keys come from the box that the older device signed with its person key: only that device can read a word or write
//   one, and what it says goes out under a key of this one exchange (shared/link/talk-seal.ts). After the digits were proved, both
//   go on with the keys of that proof (`next`), which only the two have.
// - Words are opened and handled strictly one after the other: the counters of the cipher ask for it, and the change of keys.
// - A long word goes in parts, and how long it may be altogether is said by the one who waits for it. One that is
//   longer is dropped before it is put together.
// Owns: sealing, order, parts. Never: what a word says (desk.ts, run.ts), how many exchanges there are.

import { openJson, sealJson, type Cipher } from '../../../shared/link/index.ts';
import type { Talk } from '../../devices/rendezvous/talk.ts';

export type Word = Record<string, unknown>;
export interface SealedEar { word(word: Word): Promise<void> | void; end(code?: string): void }

/** One frame of the server takes 15,000 characters; sealed and written as base64 inside JSON this much always fits. */
export const PART = 7_000;
/** The longest list there can be. Until somebody waits for more, a word has to fit into one part. */
export const LONG = 420_000;

export const isWord = (value: unknown): value is Word => typeof value === 'object' && value !== null && !Array.isArray(value);

function partsOf(word: Word): Word[] {
  const text = JSON.stringify(word);
  if (text.length <= PART) return [word];
  const parts: Word[] = [];
  for (let at = 0; at < text.length; at += PART) parts.push({ part: text.slice(at, at + PART), ...(at + PART >= text.length ? { last: true } : {}) });
  return parts;
}

export class SealedTalk {
  readonly #talk: Talk;
  #cipher: Cipher;
  #said: Promise<unknown> = Promise.resolve();
  #heard: Promise<unknown> = Promise.resolve();
  #parts = '';
  #most = PART;

  constructor(talk: Talk, cipher: Cipher) {
    this.#talk = talk;
    this.#cipher = cipher;
  }

  get over(): boolean { return this.#talk.over; }

  /** From the next word on, in both directions. Called while a word is handled, so nothing that came later is opened before. */
  next(cipher: Cipher): void { this.#cipher = cipher; }

  /** How long the word may be that this side waits for now. */
  expect(most: number): void { this.#most = most; }

  say(word: Word): void {
    const cipher = this.#cipher; // the keys of this moment, also when it goes out later
    this.#said = this.#said.then(async () => { for (const part of partsOf(word)) this.#talk.say(await sealJson(cipher, part)); }).catch(() => this.#talk.end('unreadable'));
  }

  /** Ends it, once everything said so far is on its way. This side hears nothing any more from now on. */
  end(code?: string): void {
    this.#deaf = true;
    this.#said = this.#said.then(() => this.#talk.end(code));
  }
  #deaf = false;

  hear(ear: SealedEar): void {
    const inTurn = (work: () => Promise<void> | void) => { this.#heard = this.#heard.then(() => this.#deaf ? undefined : work()).catch(() => this.#broken(ear)); };
    this.#talk.hear({
      word: (sealed) => inTurn(async () => {
        const opened = await openJson(this.#cipher, sealed);
        const word = isWord(opened) ? this.#whole(opened) : null;
        if (word === null) this.#broken(ear);
        else if (word && !this.#deaf) await ear.word(word);
      }),
      end: (code) => inTurn(() => { this.#deaf = true; ear.end(code); }),
    });
  }

  /** A word that does not open: the counters no longer match, so nothing after it could be read either. */
  #broken(ear: SealedEar): void {
    if (this.#deaf) return;
    this.end('unreadable');
    ear.end('unreadable');
  }

  /** The word, or undefined while parts are missing; null: too long, or no word. */
  #whole(word: Word): Word | undefined | null {
    if (typeof word.part !== 'string') return this.#parts ? null : word;
    if (this.#parts.length + word.part.length > this.#most) return null;
    this.#parts += word.part;
    if (word.last !== true) return undefined;
    const text = this.#parts;
    this.#parts = '';
    const whole = JSON.parse(text) as unknown;
    return isWord(whole) ? whole : null;
  }
}
