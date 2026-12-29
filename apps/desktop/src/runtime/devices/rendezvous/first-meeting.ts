// A device of the company that this PC never heard of (29.12.2026): it was let in elsewhere, and no sync has said so here yet.
// It knocks at this PC's door on the relays with `meet` and its key; under the root of the two keys it then has 2 minutes to
// show the row that lets it in. Only who holds that key can speak there, and only the row rule (company/trust.ts) decides.
// Anybody can knock at a door, so what a knock costs is bounded: 8 at once, and when all places are taken the oldest gives
// way after 15 s; a device that belongs here knocks again and gets in with its next row.
// Owns: the door, the 2 minutes. Never: a word to a device that is known here or was removed, nor any word but `row`.

import type { Message } from '../../../shared/link/find/messages.ts';
import { Words } from '../../../shared/link/find/pieces.ts';
import { doorRoot, inboxPlace } from '../../../shared/link/find/roots.ts';
import type { Way } from '../../../shared/link/find/way.ts';
import type { Logger } from '../../contracts.ts';
import type { Finding } from '../finding.ts';
import { fromB64url } from '../keys.ts';
import type { PairDeps } from './pair-way.ts';

const SECOND = 1000;
const LISTENS_FOR = 120 * SECOND;
const GIVES_WAY = 15 * SECOND;
export const MOST_GUESTS = 8;
/** The last `got` goes out before the way closes. */
const SAY_GOT = SECOND / 2;

export interface FirstMeetingDeps {
  finding: Finding;
  identity: PairDeps['identity'];
  log: Pick<Logger, 'info' | 'debug'>;
  /** In the list, also as removed or held back, or this PC itself. */
  knows(key: string): boolean;
  /** True: the rows let the device with this key in, and it is in the list now. */
  admit(rows: readonly unknown[], key: string): Promise<boolean>;
  /** The root of a device that came here is free again; it may be in the list by now. */
  free(): void;
}

interface Guest { at: number; way?: Way; over: boolean }

export class FirstMeeting {
  private readonly deps: FirstMeetingDeps;
  private door: Way | undefined;
  private readonly guests = new Map<string, Guest>();
  private round = 0;

  constructor(deps: FirstMeetingDeps) { this.deps = deps; }

  /** Finding went on or off: every way from before is closed. */
  async open(): Promise<void> {
    this.close();
    const round = this.round;
    const { root, place } = await doorRoot(this.deps.identity.publicKey);
    if (round !== this.round) return;
    this.door = this.deps.finding.way({ root, mine: place, takes: ['meet'], read: (message) => { if (message.t === 'meet') void this.knocked(message.key).catch(() => this.end(message.key)); } });
  }
  close(): void {
    this.round++;
    this.door?.close();
    this.door = undefined;
    for (const key of [...this.guests.keys()]) this.end(key);
  }
  /** One root has one way: while this is true, the root of that device is in use here. */
  holds(key: string): boolean { return this.guests.has(key); }

  private async knocked(key: string): Promise<void> {
    const { door, deps } = this;
    if (!door || this.guests.has(key) || deps.knows(key) || !this.room(door.now())) return;
    const guest: Guest = { at: door.now(), over: false };
    this.guests.set(key, guest);
    const theirs = fromB64url(key);
    const [root, mine, place] = await Promise.all([deps.identity.pairRoot(theirs), inboxPlace(deps.identity.publicKey), inboxPlace(theirs)]);
    if (guest.over) return;
    let words: Words | undefined;
    const read = (message: Message): void => { words?.read(message); };
    const way = deps.finding.way({ root: Uint8Array.from(root), mine, theirs: place, takes: ['say'], read });
    if (!way) { this.end(key); return; }
    guest.way = way;
    words = new Words(way, async (word) => {
      if (word.w !== 'row' || guest.over) return;
      if (deps.knows(key)) { this.end(key); return; } // the list heard of it meanwhile
      // Not confirmed: the same row may be good once this PC has heard of its signer.
      if (!await deps.admit(word.rows, key)) throw new Error('not let in by this row');
      deps.log.info('a device came to the door and was let in by its row', {});
      way.later(() => this.end(key), SAY_GOT);
    });
    way.later(() => this.end(key), LISTENS_FOR);
  }
  private room(now: number): boolean {
    if (this.guests.size < MOST_GUESTS) return true;
    const [key, oldest] = [...this.guests][0]!; // they stand in the order they came
    if (now - oldest.at < GIVES_WAY) return false;
    this.end(key);
    return true;
  }
  private end(key: string): void {
    const guest = this.guests.get(key);
    if (!guest) return;
    guest.over = true;
    this.guests.delete(key);
    guest.way?.close();
    this.deps.free();
  }
}
