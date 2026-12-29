// The way to a device that is only told that something ended (29.12.2026): one that was removed from the company, or one that still
// has to hear that a company left this PC (courier.ts). It reads a knock and a confirmation there, and answers a knock with the word
// `gone`: no offer, no address, no link.
//   new GoneWay(finding, () => rootsOf(identity, key), { answer: () => due, due: () => [due] });
// A device that may never have heard of this one is shown a row at its door first, as pair-way.ts does it (`shows`).
// Owns: that one way. Never: a way beside another one with the same root (its owner closes that first), or what the word says.

import type { Message, Plain } from '../../../shared/link/find/messages.ts';
import { Words } from '../../../shared/link/find/pieces.ts';
import { doorRoot, inboxPlace } from '../../../shared/link/find/roots.ts';
import type { Way } from '../../../shared/link/find/way.ts';
import type { Finding } from '../finding.ts';
import { fromB64url } from '../keys.ts';
import type { PairDeps } from './pair-way.ts';
import { UntilGot, type Due } from './until-got.ts';

const MINUTE = 60_000;
const SHOWS_AGAIN = 30 * MINUTE;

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
  /** The two public keys, and the rows that let this device in: said at the door until something was heard from there. */
  shows?: { from: string; to: string; rows(): readonly Plain[] };
}

export class GoneWay {
  private readonly says: GoneSays;
  private way: Way | undefined;
  private words: Words | undefined;
  private telling: UntilGot | undefined;
  private door: Way | undefined;
  private heard = false;
  private shownAt = -Infinity;
  private shown = 0;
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
    if (!this.says.shows) return;
    const show = (): void => { void this.show(finding).catch(() => undefined); };
    const again = (): void => { show(); way.later(again, SHOWS_AGAIN); };
    way.onUp(show);
    again();
  }
  /** One row at a time: they are of different signers, and the other side may know only one of those. */
  private async show(finding: Finding): Promise<void> {
    const { from, to, rows: all } = this.says.shows!, rows = all(), way = this.way!;
    if (this.heard || !rows.length || !way.stands() || way.now() - this.shownAt < MINUTE) return;
    this.shownAt = way.now();
    const { root, place } = await doorRoot(fromB64url(to));
    if (this.closed) return;
    this.door ??= finding.way({ root, theirs: place, takes: [], read: () => undefined });
    void this.door?.send({ t: 'meet', key: from });
    void this.words!.say({ w: 'row', rows: [rows[this.shown++ % rows.length]!] });
  }

  /** Something new may be due. */
  fresh(): void { this.telling?.fresh(); }
  close(): void { this.closed = true; this.door?.close(); this.way?.close(); }

  private read(message: Message): void {
    this.heard ||= message.t === 'hello';
    this.words!.read(message);
    const one = message.t === 'hello' ? this.says.answer() : undefined;
    if (one) void this.words!.say(one.word, one.doc).then((got) => { if (got) one.told(); });
  }
}
