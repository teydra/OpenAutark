// Ways for devices that never get a link, only texts (29.12.2026): those of a friend, who is in no company and no My ID of this person.
//   const ways = new TextWays({ finding, identity, texts, pairs: () => keys, log });
//   ways.look();       // the devices of pairs() are others now
//   ways.close();
// A way takes texts and their confirmations and nothing else: no offer, no address, no row of a list. Once the own relays stand it says
// one `hello`, so that a device with texts for this one says them now and not at its next half hour.
// Owns: one way per device of pairs(). Never: a device that has a way elsewhere (one root has one way at a time), which devices those
// are, or what a text does (texts.ts).

import { hex, random } from '../../../shared/bytes.ts';
import type { Message } from '../../../shared/link/find/messages.ts';
import { Words } from '../../../shared/link/find/pieces.ts';
import type { Way } from '../../../shared/link/find/way.ts';
import type { Logger } from '../../contracts.ts';
import type { Finding } from '../finding.ts';
import { rootsOf } from './gone-way.ts';
import type { PairDeps } from './pair-way.ts';
import type { Texts } from './texts.ts';
import { UntilGot } from './until-got.ts';

const HELLO_AGAIN = 60_000;

export interface TextWaysDeps {
  finding: Finding;
  identity: PairDeps['identity'];
  texts: Pick<Texts, 'due' | 'onChange' | 'take'>;
  /** The keys of the devices to write with. */
  pairs(): Iterable<string>;
  log: Pick<Logger, 'warn'>;
}

export class TextWays {
  private readonly deps: TextWaysDeps;
  private readonly ways = new Map<string, TextWay>();
  private readonly offs: Array<() => void>;
  private closed = false;

  constructor(deps: TextWaysDeps) {
    this.deps = deps;
    this.offs = [
      deps.finding.onChange(() => { this.clear(); this.look(); }), // on or off: every way from before is closed
      deps.texts.onChange(() => { for (const way of this.ways.values()) way.fresh(); }),
    ];
    this.look();
  }

  look(): void {
    if (this.closed) return;
    const wanted = new Set(this.deps.pairs());
    for (const [key, way] of this.ways) if (!wanted.has(key)) { way.close(); this.ways.delete(key); }
    for (const key of wanted) if (!this.ways.has(key)) this.ways.set(key, new TextWay(key, this.deps));
  }
  close(): void {
    this.closed = true;
    for (const off of this.offs.splice(0)) off();
    this.clear();
  }
  private clear(): void {
    for (const way of this.ways.values()) way.close();
    this.ways.clear();
  }
}

class TextWay {
  private way: Way | undefined;
  private words: Words | undefined;
  private telling: UntilGot | undefined;
  private helloAt = -Infinity;
  private closed = false;

  constructor(key: string, deps: TextWaysDeps) {
    this.open(key, deps).catch((error: unknown) => deps.log.warn('no way over the public relays for texts', { error: String(error) }));
  }

  private async open(key: string, { finding, identity, texts }: TextWaysDeps): Promise<void> {
    const { root, mine, theirs } = await rootsOf(identity, key);
    if (this.closed) return;
    const way = finding.way({ root: Uint8Array.from(root), mine: Uint8Array.from(mine), theirs: Uint8Array.from(theirs), takes: ['hello', 'say', 'got'], read: (message) => this.read(message) });
    if (!way) return;
    this.way = way;
    this.words = new Words(way, async (word) => { if (word.w === 'text') await texts.take(key, word); });
    this.telling = new UntilGot(way, this.words, () => texts.due(key));
    way.onUp(() => this.hello());
    this.hello();
    this.telling.fresh();
  }
  fresh(): void { this.telling?.fresh(); }
  close(): void { this.closed = true; this.way?.close(); }

  private hello(): void {
    const way = this.way!;
    if (!way.stands() || way.now() - this.helloAt < HELLO_AGAIN) return;
    this.helloAt = way.now();
    void way.send({ t: 'hello', n: hex(random(16)), relays: 1 });
  }
  private read(message: Message): void {
    this.words!.read(message);
    this.telling!.heard();
  }
}
