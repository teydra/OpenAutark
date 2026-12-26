// A device that was let in asks for the list (My ID, joining): it never got it, or this one was off when it came in. It has proved
// its key, and no more is needed: what it gets is what a line would bring it. It takes no place and rings nowhere.
// Looked at first, counted then: only a request that holds draws from what its key may ask.
// Owns: who gets an answer here, and how often. Never: the list (speaker.ts), places and digits (desk.ts).

import { isKey, isSig } from '../../../shared/person/index.ts';
import { signedBy } from '../../../shared/person/keys.ts';
import type { Timers } from '../../flow/timers.ts';
import { verify } from '../own.ts';
import type { Speaker } from '../speaker.ts';
import type { DeskDeps } from './desk.ts';
import type { Rate } from './rate.ts';
import { isWord, type SealedTalk, type Word } from './sealed.ts';
import { againText, CODES, JOIN_MS, WAY } from './words.ts';

/** First words of devices that say they were let in, all of them together. */
const LOOKS_A_MINUTE = 600;
/** Of one key, and only those it signed itself. */
const AGAIN_A_MINUTE = 30;
/** Ways that brought nobody in; each costs up to 64 signatures. */
const WAYS_A_MINUTE = 10;

/** The other side ends it once it has the list; it is not waited for longer than that. */
export function endLater(talk: SealedTalk, timers: Timers): void {
  const timer = timers.set(() => talk.end(CODES.done), JOIN_MS);
  talk.hear({ word: () => {}, end: () => timers.clear(timer) });
}

export class Again {
  readonly #deps: Pick<DeskDeps, 'speaker' | 'store' | 'card' | 'timers' | 'events'>;
  readonly #rate: Rate;
  #stopped = false;

  constructor(deps: Pick<DeskDeps, 'speaker' | 'store' | 'card' | 'timers' | 'events'>, rate: Rate) { this.#deps = deps; this.#rate = rate; }

  stop(): void { this.#stopped = true; }

  hear(talk: SealedTalk, asked: unknown, e: string): void {
    const { speaker, store, events } = this.#deps;
    const { me, root } = store.look();
    const { key, sig } = isWord(asked) ? asked : {} as Word;
    if (!me || !root || !isKey(key) || !isSig(sig) || !this.#rate.take('looks', LOOKS_A_MINUTE)
      || !signedBy(verify, key, againText(root, me, key, e), sig) || !this.#rate.take(`again ${key}`, AGAIN_A_MINUTE)) { talk.end(CODES.unavailable); return; }
    const say = (given: ReturnType<Speaker['give']>) => {
      if (given && 'list' in given) talk.say({ t: 'list', list: given.list, card: this.#deps.card() });
      else talk.say(given ? { t: 'notice', notice: given.notice } : { t: 'unknown' }); // sealed: the server cannot say it in our name
    };
    const known = speaker.give(key);
    say(known);
    if (known) { endLater(talk, this.#deps.timers); return; }
    talk.expect(WAY);
    const timer = this.#deps.timers.set(() => talk.end(CODES.timeout), JOIN_MS);
    talk.hear({
      word: (word) => {
        this.#deps.timers.clear(timer);
        if (word.t !== 'way' || this.#stopped || !this.#rate.free('way', WAYS_A_MINUTE)) { talk.end(CODES.unavailable); return; }
        const given = speaker.meet(key, word.way);
        if (!given || !('list' in given)) this.#rate.take('way', WAYS_A_MINUTE);
        say(given);
        endLater(talk, this.#deps.timers);
        if (given && 'list' in given) events.met(key);
      },
      end: () => this.#deps.timers.clear(timer),
    });
  }
}
