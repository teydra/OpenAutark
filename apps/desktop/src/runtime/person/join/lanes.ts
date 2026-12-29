// A new device asks two ways at once (My ID, joining): the new one over the relays and the home network (devices/typed.ts), and the
// old one through the server (request.ts, search.ts), which only versions before it understand. Whichever proves first lets it in.
// - One claim, taken without a wait in between: the new way in `found`, the old one when its request has its one right proof. What the
//   other way brings after that is turned away before this device gave its word, so nobody stores it twice.
// - One set of digits: four for the new way, their first two for the old one. The sealed old request names the new one (`ask2`), so a
//   device that hears both shows it once (typed-twins.ts).
// - What goes wrong on the old way empties that way alone, and it is tried again while the digits stand: the server may be away for
//   good. A wrong proof there, or the person's no, ends both. "Nobody answered" is said when both have nothing.
// - A code of the new kind names no number, so it goes the new way alone; one of the old kind goes the old way alone.
// Owns: the two ways of one request, the digits, the claim. Never: this device's word and the list (run.ts), a proof.
// The server's half goes in one cut: `#old` and all that names it here, with request.ts, search.ts, server-line.ts and near-ask.ts' dial.

import type { Qr } from '../../../shared/link/find/links.ts';
import { REQUEST_FOR } from '../../../shared/link/typed/rules.ts';
import type { Taker } from '../../../shared/link/typed/proof.ts';
import type { JoinStop } from '../../../shared/model/my-id.ts';
import type { ScanCode } from '../../../shared/person/index.ts';
import type { Clock } from '../../contracts.ts';
import { newDigits, type Asking, type Pairing } from '../../devices/typed.ts';
import { bothOf } from '../../devices/typed-twins.ts';
import type { Timers } from '../../flow/timers.ts';
import { cardOf, type Card } from '../notes.ts';
import { Request, type Found, type Right, type Stop } from './request.ts';
import { Search, SEARCH_MS } from './search.ts';
import type { ServerLine } from './server-line.ts';
import type { Tries } from './tries.ts';
import { CODES } from './words.ts';

/** `code`: the old kind, through the server. `qr`: the new kind. */
export type Target = { number: string } | { code: ScanCode } | { qr: Qr };
export type NearTo = { number: string; at?: string[] };
/** The device that proved it, and the My ID it is in. */
export interface By { root: string; by: string }
/** `right`: proved the old way, and nothing was said yet. `out`: this device's word went out the new way and no list came;
 *  `no`: that device itself said that it did not let it in. */
export type LanesEnd = { right: Right } | { stop: Stop } | { out: By; no?: 'declined' | 'full' };
export interface Shown { digits: string; until: number; older?: true }

/** From the end of one look for places on the own network to the next. */
const PLACES_MS = 5_000;
/** The old way once more after a search that found nobody. The server counts those. */
const NOBODY_MS = 30_000;
/** A shown code lies in front of the person: whoever shows it answers soon or not at all. */
const SCAN_MS = 60_000;

export interface LanesDeps {
  to: Target;
  /** The key this device joins with, and what it signs. */
  key: string;
  sign(text: string): string | Promise<string>;
  card(): Card;
  tries: Tries;
  clock: Clock;
  timers: Timers;
  pairing?: Pairing;
  /** The old way's. */
  line(): ServerLine;
  /** `found`: who answers there the old way. `place`: where somebody of that number listens. */
  near?(to: NearTo, found?: (found: Found) => void, place?: (at: string) => void): Promise<void>;
  removed(by: By): boolean;
  /** This device's word for the one that proved it (`at`: when), or why it gives none. */
  word(by: By & { join: string; at: number }): Promise<{ sig: string } | JoinStop | undefined>;
  /** False: this was no list it can stand in. */
  took(by: By, given: { list: unknown; card?: Card }): Promise<boolean>;
  changed(): void;
  /** Something unforeseen, for the log. */
  broke(error: unknown): void;
}

export class Lanes {
  readonly #deps: LanesDeps;
  readonly #timers = new Set<ReturnType<Timers['set']>>();
  #over = false;
  #claimed: 'new' | 'old' | undefined;
  // the new way
  #asking: Asking | undefined;
  #digits = '';
  #until = 0;
  #counted = false;
  #by: By | undefined;
  #at = 0;
  #refused: JoinStop | undefined;
  #out = false;
  #keeping = false;
  // the old way
  #request: Request | undefined;
  #search: Search | undefined;
  #older = false;
  #why: Stop | undefined;
  #resolve!: (end: LanesEnd) => void;
  /** Comes once, or never: after `stop`, and when `took` said yes. */
  readonly outcome = new Promise<LanesEnd>((resolve) => { this.#resolve = resolve; });

  constructor(deps: LanesDeps) { this.#deps = deps; }

  get proved(): boolean { return this.#claimed !== undefined || this.#request?.proved === true; }
  /** What the screen shows. `older`: a device that knows only the old way holds the request too. */
  get shown(): Shown | undefined {
    if (this.#over) return undefined;
    const old = this.#request?.shown;
    return this.#asking && this.#digits ? { digits: this.#digits, until: this.#until, ...(old ? { older: true as const } : {}) } : old;
  }

  async run(): Promise<void> {
    const { to, pairing } = this.#deps;
    if (pairing && !('code' in to)) await this.#new(pairing, to);
    if (this.#over || this.#claimed) return;
    if (!('qr' in to)) this.#old(to);
    else if (!this.#asking) this.#end({ stop: { stop: 'offline' } });
  }

  stop(): void {
    if (this.#over) return;
    this.#over = true;
    this.#shut();
  }

  // ---------------------------------------------------------------- the new way

  async #new(pairing: Pairing, to: { number: string } | { qr: Qr }): Promise<void> {
    const { key, sign, card, clock, removed, took } = this.#deps;
    const typed = 'number' in to;
    const digits = typed ? newDigits() : '';
    const { name, kind } = card();
    const by = ({ id, key: who }: Taker): By => ({ root: id, by: who });
    let asking: Asking;
    try {
      asking = await pairing.ask({
        to: typed ? { number: to.number, digits } : { qr: to.qr.value, fingerprint: to.qr.fingerprint },
        places: typed ? [] : to.qr.at,
        want: 'device', kind, me: { key, sign }, about: { dev: { name, kind, pub: key } },
        removed: (taker) => removed(by(taker)),
        wrong: () => this.#count(),
        found: (taker) => {
          if (this.#over || this.#claimed) return; // `join` turns it away
          this.#claimed = 'new';
          this.#by = by(taker);
          this.#at = clock.now();
          this.#endOld();
          this.#deps.changed();
        },
        join: (taker, join) => this.#word(by(taker), join),
        keep: async (done, { taker }) => {
          if (this.#over) throw new Error('It is over here.');
          this.#keeping = true; // from here on `stop` leaves it alone: the other one must not hear that it ended
          const other = cardOf(done.dev);
          try { if (!await took(by(taker), { list: done.list, ...(other ? { card: other } : {}) })) throw new Error('This list does not hold.'); }
          finally { this.#keeping = false; }
        },
      });
    } catch (error) { this.#deps.broke(error); return; }
    if (this.#over) { asking.stop(); return; }
    this.#asking = asking;
    this.#digits = digits;
    this.#until = clock.now() + REQUEST_FOR;
    void asking.end.then((end) => { if (!end.ok) this.#newOver(end.why); });
    if (typed) void this.#places(to.number, asking);
    else this.#later(() => { if (!this.#claimed) this.#end({ stop: { stop: 'scan' } }); }, SCAN_MS);
    this.#deps.changed();
  }

  async #word(by: By, join: string): Promise<string> {
    if (this.#over || this.#claimed !== 'new' || this.#by?.by !== by.by) throw new Error('Another device was first.');
    const word = await this.#deps.word({ ...by, join, at: this.#at });
    if (this.#over || typeof word !== 'object') {
      if (typeof word === 'string') this.#refused = word;
      throw new Error('This device gives no word.');
    }
    this.#out = true;
    return word.sig;
  }

  /** Where devices of that number listen on the own network, for as long as it asks: the other one is often opened later. */
  async #places(number: string, asking: Asking): Promise<void> {
    const { near } = this.#deps;
    while (near && !this.#over && !this.#claimed && this.#asking === asking) {
      await near({ number }, undefined, (at) => asking.at(at)).catch(() => {});
      await new Promise<void>((resolve) => { this.#later(resolve, PLACES_MS); });
    }
  }

  /** One request counts once, however many of its three tries were wrong. */
  #count(): void {
    const { to, tries } = this.#deps;
    if (this.#counted || !('number' in to)) return;
    this.#counted = true;
    tries.wrong(to.number);
  }

  #newOver(why: string): void {
    this.#asking = undefined;
    if (this.#over || this.#claimed === 'old') return;
    if (this.#claimed) {
      if (!this.#out) this.#end({ stop: { stop: this.#refused ?? 'late' } });
      else this.#end({ out: this.#by!, ...(why === 'declined' ? { no: why } : why === 'busy' ? { no: 'full' as const } : {}) });
      return;
    }
    if ('qr' in this.#deps.to) { this.#end({ stop: { stop: 'scan' } }); return; }
    if (why === 'wrong') { this.#count(); this.#end({ stop: { stop: 'no-match' } }); return; }
    if (this.#request?.proved) return; // the old way has its proof and only waits for the others
    // The time is over for both. What the old way met is said where it helps; that the server is away is no news here.
    const met = this.#why && !['offline', 'nobody', 'late'].includes(this.#why.stop) ? this.#why : undefined;
    this.#end({ stop: met ?? { stop: this.#older || this.#request?.shown ? 'late' : 'nobody' } });
  }

  // ---------------------------------------------------------------- the old way, through the server

  #old(to: { number: string } | { code: ScanCode }, round = 0): void {
    const { key, card, tries, clock, timers, near, line } = this.#deps;
    const typed = 'number' in to;
    const number = typed ? to.number : to.code.number;
    const asking = this.#asking;
    const request = this.#request = new Request({
      to, key, kind: card().kind, tries, clock, timers,
      changed: () => { if (request.shown) this.#older = true; this.#deps.changed(); },
      ...(asking ? { digits: this.#digits.slice(0, 2), ask2: bothOf(asking) } : {}),
    });
    const ended = (stop: Stop): void => {
      if (this.#request !== request || this.#claimed || this.#over) return;
      this.#endOld();
      this.#oldOver(to, stop, round);
    };
    const search = this.#search = new Search({
      typed, number, line: line(), request, clock, timers, stop: ended,
      ...(near ? { near: (found: (found: Found) => void) => near(typed ? { number } : { number, at: to.code.at }, found) } : {}),
      ...(round ? { misses: 1 } : {}),
    });
    void search.run().catch((error: unknown) => { this.#deps.broke(error); ended({ stop: 'late' }); });
    void request.outcome.then((outcome) => {
      if ('stop' in outcome) { ended(outcome); return; }
      if (this.#over || this.#claimed) { outcome.talk.end(CODES.cancelled); return; }
      this.#claimed = 'old';
      this.#end({ right: outcome });
    });
  }

  #oldOver(to: { number: string } | { code: ScanCode }, stop: Stop, round: number): void {
    if (!this.#asking || stop.stop === 'no-match' || stop.stop === 'declined') { this.#end({ stop }); return; }
    this.#why = stop;
    const wait = stop.again !== undefined ? Math.max(SEARCH_MS, stop.again - this.#deps.clock.now()) : stop.stop === 'offline' ? SEARCH_MS : stop.stop === 'nobody' ? NOBODY_MS : undefined;
    if (wait !== undefined) this.#later(() => { if (!this.#claimed && this.#asking) this.#old(to, round + 1); }, wait);
    this.#deps.changed();
  }

  #endOld(): void {
    const search = this.#search;
    const request = this.#request;
    this.#search = this.#request = undefined;
    search?.stop();
    request?.cancel();
  }

  // ----------------------------------------------------------------

  #end(end: LanesEnd): void {
    if (this.#over) return;
    this.#over = true;
    this.#shut();
    this.#resolve(end);
  }
  #shut(): void {
    for (const timer of this.#timers) this.#deps.timers.clear(timer);
    this.#timers.clear();
    this.#endOld();
    if (!this.#keeping) this.#asking?.stop();
  }
  #later(run: () => void, ms: number): void {
    const timer = this.#deps.timers.set(() => { this.#timers.delete(timer); run(); }, ms);
    this.#timers.add(timer);
  }
}
