// The way to a device that is only told that something ended (29.12.2026): one that was removed from the company, or one that still
// has to hear that a company left this PC (courier.ts). It reads a knock and a confirmation there, and answers a knock with the word
// `gone`: no offer, no address, no link.
//   new GoneWay(finding, () => rootsOf(identity, key), { answer: () => due, due: () => [due] });
// Owns: that one way. Never: a way beside another one with the same root (its owner closes that first), or what the word says.

import type { Message } from '../../../shared/link/find/messages.ts';
import { Words } from '../../../shared/link/find/pieces.ts';
import { inboxPlace } from '../../../shared/link/find/roots.ts';
import type { Way } from '../../../shared/link/find/way.ts';
import type { Finding } from '../finding.ts';
import { fromB64url } from '../keys.ts';
import type { PairDeps } from './pair-way.ts';
import { UntilGot, type Due } from './until-got.ts';

/** What two devices share on the relays, and the places where each of them listens. */
export interface PairRoots { root: Uint8Array; mine: Uint8Array; theirs: Uint8Array }

export async function rootsOf(identity: PairDeps['identity'], key: string): Promise<PairRoots> {
  const pub = fromB64url(key);
  const [root, mine, theirs] = await Promise.all([identity.pairRoot(pub), inboxPlace(identity.publicKey), inboxPlace(pub)]);
  return { root, mine, theirs };
}

export interface GoneSays {
  /** What a knock is answered with; undefined: nothing. */
  answer(): Due | undefined;
  /** What it is told without having knocked. */
  due(): readonly Due[];
}

export class GoneWay {
  private readonly says: GoneSays;
  private way: Way | undefined;
  private words: Words | undefined;
  private telling: UntilGot | undefined;
  private closed = false;
  /** Settles when the way is open, or cannot be. */
  readonly ready: Promise<void>;

  constructor(finding: Finding, roots: () => Promise<PairRoots>, says: GoneSays) {
    this.says = says;
    this.ready = this.open(finding, roots);
  }

  private async open(finding: Finding, roots: () => Promise<PairRoots>): Promise<void> {
    const { root, mine, theirs } = await roots();
    if (this.closed) return;
    const way = finding.way({ root: Uint8Array.from(root), mine: Uint8Array.from(mine), theirs: Uint8Array.from(theirs), takes: ['hello', 'got'], read: (message) => this.read(message) });
    if (!way) return;
    this.way = way;
    this.words = new Words(way, () => undefined);
    this.telling = new UntilGot(way, this.words, () => this.says.due());
    this.telling.fresh();
  }

  /** Something new may be due. */
  fresh(): void { this.telling?.fresh(); }
  close(): void { this.closed = true; this.way?.close(); }

  private read(message: Message): void {
    this.words!.read(message);
    const one = message.t === 'hello' ? this.says.answer() : undefined;
    if (one) void this.words!.say(one.word, one.doc).then((got) => { if (got) one.told(); });
  }
}
