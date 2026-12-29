// Longer words over the public relays (29.12.2026): a word goes out in pieces, and the other side says `got` once it has kept it.
//   const words = new Words(way, async (word) => { await store(word); });
//   if (!(await words.say({ w: 'text', msg }))) ...   // nobody confirmed it in about a minute
// The reader may get a word twice (its `got` was lost and the app started anew in between), so storing it twice must do no harm.
// Owns: cutting, sending again, putting together, `got`. Never: which words are allowed under this root, or what is in them.

import { hex, random } from '../../bytes.ts';
import { cutWord, joinWord, readWord, writeWord, type Message, type Say, type Word } from './messages.ts';
import type { Way } from './way.ts';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** Waits for `got` after the last piece went out, then the pieces go again; after the last wait it is over. */
const WAITS = [4, 8, 18, 10].map((one) => one * SECOND);
const MOST_COMING = 8;
/** An unfinished word is forgotten this long after its last piece. */
const UNFINISHED_FOR = 2 * MINUTE;
const REMEMBERED = 10 * MINUTE;
/** All pieces of a word that is sent again would each ask for a `got`. */
const GOT_EVERY = 10 * SECOND;

/** What carries the pieces: a way over the relays, or one in the home network (typed/home.ts). */
export type Path = Pick<Way, 'sends' | 'send' | 'later' | 'onEnd' | 'now' | 'close'>;

interface Coming { pieces: Map<number, Say>; of: number; forget(): void }

export class Words {
  private readonly way: Path;
  private readonly take: (word: Word) => void | Promise<void>;
  private readonly saying = new Map<string, { result: Promise<boolean>; end(got: boolean): void }>();
  private readonly coming = new Map<string, Coming>();
  /** Words that were kept, and when their `got` last went out. */
  private readonly kept = new Map<string, number>();

  /** `take` keeps a word; its `got` goes out once it is done. If it throws, the other side sends the word again. */
  constructor(way: Path, take: (word: Word) => void | Promise<void>) {
    this.way = way;
    this.take = take;
    way.onEnd(() => {
      for (const one of [...this.saying.values()]) one.end(false);
      this.coming.clear();
    });
  }

  /** True: the other side kept it. `doc`: the same for a word that is said again later, so it is not taken twice. */
  say(word: Word, doc: string = hex(random(8))): Promise<boolean> {
    if (!this.way.sends) throw new Error('this way only listens');
    const already = this.saying.get(doc);
    if (already) return already.result;
    const pieces = cutWord(writeWord(word), doc);
    let end!: (got: boolean) => void;
    const result = new Promise<boolean>((resolve) => {
      let over = false;
      let cancel = (): void => {};
      end = (got) => { over = true; cancel(); this.saying.delete(doc); resolve(got); };
      const round = async (at: number): Promise<void> => {
        await Promise.all(pieces.map((one) => this.way.send(one)));
        if (!over) cancel = this.way.later(() => { if (at + 1 < WAITS.length) void round(at + 1); else end(false); }, WAITS[at]!);
      };
      void round(0);
    });
    this.saying.set(doc, { result, end });
    return result;
  }

  /** Every message of the way; those of another kind are left to others. */
  read(message: Message): void {
    if (message.t === 'got') this.saying.get(message.doc)?.end(true);
    if (message.t === 'say') this.piece(`${message.f}:${message.doc}`, message);
  }

  private piece(name: string, piece: Say): void {
    if (this.kept.has(name)) { this.got(name, piece.doc); return; }
    let one = this.coming.get(name);
    if (!one) {
      // The oldest gives way: its sender may have ended long ago.
      if (this.coming.size >= MOST_COMING) this.drop(this.coming.keys().next().value!);
      this.coming.set(name, one = { pieces: new Map(), of: piece.of, forget: () => {} });
    }
    if (piece.of !== one.of || one.pieces.size === one.of) return;
    one.pieces.set(piece.k, piece);
    one.forget();
    one.forget = this.way.later(() => this.coming.delete(name), UNFINISHED_FOR);
    if (one.pieces.size === one.of) void this.whole(name, piece.doc, one);
  }
  private async whole(name: string, doc: string, one: Coming): Promise<void> {
    const json = joinWord([...one.pieces.values()]);
    const word = json && readWord(json);
    // A word nobody here knows was received all the same: sending it again would not help.
    try { if (word) await this.take(word); } catch { this.drop(name); return; }
    this.drop(name);
    this.kept.set(name, -Infinity);
    this.way.later(() => this.kept.delete(name), REMEMBERED);
    this.got(name, doc);
  }
  private drop(name: string): void { this.coming.get(name)?.forget(); this.coming.delete(name); }
  private got(name: string, doc: string): void {
    const now = this.way.now();
    if (Math.abs(now - this.kept.get(name)!) < GOT_EVERY) return;
    this.kept.set(name, now);
    void this.way.send({ t: 'got', doc });
  }
}
