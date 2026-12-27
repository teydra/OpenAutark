// One exchange between a person's new device and one that is already in ("My ID", joining), as both ends hold it: words there and
// back until one side ends it. The meeting server carries it (relay-asks.ts) or the own network does; who listens cannot tell.
// Owns: the words that came before anybody listened, and that an end is told once. Never: what a word means (it is sealed),
// time, or how many exchanges there may be.

export interface TalkWire { say(word: string): void; end(code?: string): void }
export interface TalkEar { word(word: string): void; end(code?: string): void }

/** So many words wait until somebody listens; the server passes on no more in one exchange either. */
const MOST_WAITING = 64;

export class Talk {
  readonly #wire: TalkWire;
  #ear: TalkEar | undefined;
  #waiting: string[] = [];
  #over: { code?: string } | undefined;

  constructor(wire: TalkWire) { this.#wire = wire; }

  get over(): boolean { return this.#over !== undefined; }

  say(word: string): void { if (!this.#over) this.#wire.say(word); }

  /** This side ends it; its own ear hears nothing of that. */
  end(code?: string): void {
    if (this.#over) return;
    this.#over = code === undefined ? {} : { code };
    this.#ear = undefined;
    this.#waiting = [];
    this.#wire.end(code);
  }

  /** Everything that came so far first, then what comes. */
  hear(ear: TalkEar): void {
    const waiting = this.#waiting;
    this.#waiting = [];
    this.#ear = ear;
    for (const word of waiting) ear.word(word);
    if (this.#over) ear.end(this.#over.code);
  }

  // ---------------------------------------------------------------- the carrier's side

  came(word: string): void {
    if (this.#over) return;
    if (this.#ear) this.#ear.word(word);
    else if (this.#waiting.length < MOST_WAITING) this.#waiting.push(word);
    else this.end('limit');
  }

  /** The other side, or the way to it, is gone. */
  ended(code?: string): void {
    if (this.#over) return;
    this.#over = code === undefined ? {} : { code };
    this.#ear?.end(code);
  }
}
