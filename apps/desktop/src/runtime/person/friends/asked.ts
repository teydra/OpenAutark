// Somebody asks to be this person's friend (29.12.2026), at the device that speaks for the My ID:
//   by the nine digits    the four digits they see are typed here. join/taking.ts holds the one listener on that number and hands over
//                         every request of a person (`door`)
//   by the code here      whoever scans it stands in front of the screen and is in
//   by the copied link    it can be passed on, so it takes a yes here
// - Nobody but the person lets a friend in: no agent has a tool for it.
// - Three requests in a row that came to nothing, and no notice comes any more until the person does something with friends. The
//   request itself stays visible.
// Owns: these requests, the code and the link. Never: the proof (shared/link/typed), a request of the person's own new device.

import { createHash, randomBytes } from 'node:crypto';
import { own } from '../../../shared/bytes.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { qrText } from '../../../shared/link/find/links.ts';
import type { FriendNote, Plain } from '../../../shared/link/find/messages.ts';
import type { Asked, Desk, DeskSpec } from '../../../shared/link/typed/desk.ts';
import { digitsSecret } from '../../../shared/link/typed/proof.ts';
import { CODE_FOR, isDigits, REQUEST_FOR, TRIES } from '../../../shared/link/typed/rules.ts';
import type { FriendAsking, FriendEntered, FriendRow } from '../../../shared/model/friends.ts';
import { fromB64url } from '../../devices/keys.ts';
import type { Listening, Pairing } from '../../devices/typed.ts';
import type { Timers } from '../../flow/timers.ts';
import { plain } from '../notes.ts';
import type { FriendsAt } from './at.ts';
import { befriend, noted, roomFor, theirList } from './befriend.ts';

type Admit = DeskSpec['admit'];
type Mine = Parameters<Admit>[1];
type Timer = ReturnType<Timers['set']>;

/** What join/taking.ts hands over from the listener on the own number. */
export interface Door {
  came(asked: Asked, desk: () => Desk | undefined): void;
  over(asked: Asked, end: Parameters<DeskSpec['over']>[1]): void;
  admit(asked: Asked, mine: Mine): ReturnType<Admit>;
  back(note: FriendNote): void;
}

export interface AskedDeps {
  at: FriendsAt;
  pairing: Pick<Pairing, 'listen'>;
  name(): string;
  /** The entries that show this device in this person's list (speaker.ts, `way`). */
  chain(): Plain[];
  /** Where the own network finds this device, `ip:port`. */
  places(): string[];
  timers: Timers;
  rings(): void;
  added(row: FriendRow): void;
  /** The note of somebody who was added came back. */
  noted(): void;
}

/** The secret of the code or the link; it lets in one person. */
interface Value { value: Uint8Array; until: number; listening: Promise<Listening>; ends?: Timer; closes?: Timer; over?: true }
interface Tap { q: string; name?: string; until: number; say(yes?: boolean): void }

/** How long the code still counts after its view was closed, and a used one after that: they may not have heard the answer. */
const STAYS = 5 * 60_000;
const LINGERS = 60_000;
/** Requests that came to nothing until no notice comes. */
const MISSED = 3;

export class AskedHere implements Door {
  readonly #deps: AskedDeps;
  readonly #came = new Map<string, { until: number; desk: () => Desk | undefined }>();
  readonly #ends = new Map<string, (end: FriendEntered | Error) => void>();
  readonly #open = new Set<Listening>();
  readonly #timers = new Set<Timer>();
  #code: Value | undefined;
  #link: Value | undefined;
  #tap: Tap | undefined;
  #missed = 0;
  #stopped = false;
  constructor(deps: AskedDeps) { this.#deps = deps; }

  /** The one the person sees; others wait behind it. */
  get state(): FriendAsking | undefined {
    const tap = this.#tap;
    if (tap) return { until: tap.until, tap: { id: tap.q, ...(tap.name ? { name: tap.name } : {}) } };
    const one = this.#first;
    return one && { until: this.#came.get(one.q)!.until, ...(one.left < TRIES ? { left: one.left } : {}) };
  }

  /** The person does something with friends: from now on a request is told again. */
  loud(): void { this.#missed = 0; }

  async enter(digits: string): Promise<FriendEntered> {
    if (!isDigits(digits)) throw new WorkforceError('bad_request', 'Type the four digits your friend sees.');
    this.loud();
    const one = this.#first;
    const desk = one && this.#came.get(one.q)!.desk();
    if (!one || !desk) return { no: 'ended' };
    const end = this.#end(one.q);
    end.catch(() => {}); // after wrong digits nobody waits for it
    const said = await desk.enter(one.q, digitsSecret(digits));
    if (said === 'right') return end;
    this.#ends.delete(one.q);
    this.#deps.at.changed();
    if (said === 'crowded') throw new WorkforceError('unavailable', 'Several people asked at once, so no digits count for five minutes. Use the QR code instead, or try again then.');
    if (said === 'gone') return { no: 'ended' };
    return { no: 'wrong', left: said === 'over' ? 0 : this.#first?.q === one.q ? this.#first.left : 0 };
  }

  decline(): void {
    if (this.#tap) { this.#tap.say(false); return; }
    const one = this.#first;
    if (one) this.#came.get(one.q)!.desk()?.decline(one.q);
    this.#deps.at.changed();
  }

  /** The answer to whoever opened the copied link. */
  async answer(id: string, yes: boolean): Promise<void> {
    this.loud();
    if (this.#tap?.q !== id) return;
    const end = this.#end(id);
    this.#tap.say(yes);
    await end;
  }

  /** The code for the screen and the link to copy, each with a value of its own. The same ones until somebody came in with them. */
  async code(): Promise<{ qr: string; url: string; until: number }> {
    this.loud();
    this.#code ??= this.#value(async (one, asked, mine) => { this.#use(one); return this.admit(asked, mine); });
    this.#clear(this.#code.closes);
    delete this.#code.closes;
    this.#link ??= this.#value(async (one, asked, mine) => {
      if (this.#tap) return 'busy';
      const yes = await this.#ask(asked, mine.name);
      if (yes === undefined || this.#stopped) return 'ended';
      this.#use(one);
      if (yes) return this.admit(asked, mine);
      this.#settle(asked.q, { no: 'ended' });
      return 'declined';
    });
    const [code, link] = [this.#code, this.#link];
    try { return { qr: await this.#text(code), url: await this.#text(link), until: Math.min(code.until, link.until) }; } catch (error) {
      this.#drop(code); this.#drop(link);
      throw new WorkforceError('unavailable', 'The code could not be made now. Check the connection and try again.', { cause: error });
    }
  }

  codeClosed(): void {
    const code = this.#code;
    if (code && code.closes === undefined) code.closes = this.#later(() => this.#drop(code), STAYS);
  }

  stop(): void {
    if (this.#stopped) return;
    this.#stopped = true;
    this.#tap?.say();
    for (const listening of this.#open) listening.close();
    for (const timer of this.#timers) this.#deps.timers.clear(timer);
    for (const q of [...this.#ends.keys()]) this.#settle(q, { no: 'ended' });
  }

  // ---------------------------------------------------------------- the door

  came({ q }: Asked, desk: () => Desk | undefined): void {
    this.#came.set(q, { until: this.#deps.at.now() + REQUEST_FOR, desk });
    if (this.#missed < MISSED) this.#deps.rings();
    this.#deps.at.changed();
  }

  over({ q }: Asked, end: Parameters<Door['over']>[1]): void {
    this.#came.delete(q);
    if (this.#stopped) return;
    this.#missed = end.ok ? 0 : this.#missed + 1;
    this.#settle(q, { no: !end.ok && end.why === 'late' ? 'late' : 'ended' }); // after a yes nobody waits any more
    this.#deps.at.changed();
  }

  /** They proved it: from here on the two are friends. */
  async admit({ q }: Asked, { id = '', key, name, chain }: Mine): ReturnType<Admit> {
    const { at, added } = this.#deps;
    if (this.#stopped) return 'ended';
    const came = { id, key, name, list: chain };
    const [own, list] = [at.own(), theirList(at, came)];
    if (!own || !list) { this.#settle(q, { no: 'ended' }); return 'ended'; }
    if (!roomFor(at, id)) { this.#settle(q, new WorkforceError('conflict', 'No more friends fit here.')); return 'busy'; }
    let kept: ReturnType<typeof befriend>;
    try { kept = befriend(at, came, list); } catch (error) {
      this.#settle(q, new WorkforceError('unavailable', 'This device could not write to its disk. Try again.', { cause: error }));
      return 'busy';
    }
    added(kept.row);
    this.#settle(q, { ok: true, name: kept.row.name });
    return { name: this.#deps.name(), note: kept.mine, list: own as unknown as Plain[] };
  }

  back(note: FriendNote): void {
    try { noted(this.#deps.at, note); } catch { return; } // the friend is there without it; it comes with the next adding
    this.#deps.noted();
    this.#deps.at.changed();
  }

  // ---------------------------------------------------------------- who waits

  get #first(): Asked | undefined {
    for (const { desk } of this.#came.values()) {
      const one = desk()?.list().find(({ q, want }) => want === 'person' && this.#came.has(q));
      if (one) return one;
    }
    return undefined;
  }

  async #end(q: string): Promise<FriendEntered> {
    const end = await new Promise<FriendEntered | Error>((resolve) => { this.#ends.set(q, resolve); });
    if (end instanceof Error) throw end;
    return end;
  }
  #settle(q: string, end: FriendEntered | Error): void {
    this.#ends.get(q)?.(end);
    this.#ends.delete(q);
  }

  #ask({ q }: Asked, given: unknown): Promise<boolean | undefined> {
    const { at, rings } = this.#deps;
    return new Promise((resolve) => {
      const name = plain(given);
      const tap: Tap = {
        q, ...(name ? { name } : {}), until: at.now() + REQUEST_FOR,
        say: (yes) => {
          if (this.#tap !== tap) return;
          this.#tap = undefined;
          this.#clear(timer);
          resolve(yes);
          at.changed();
        },
      };
      const timer = this.#later(() => tap.say(), REQUEST_FOR);
      this.#tap = tap;
      at.changed();
      if (this.#missed < MISSED) rings();
    });
  }

  // ---------------------------------------------------------------- the code and the link

  #value(admit: (one: Value, asked: Asked, mine: Mine) => ReturnType<Admit>): Value {
    const { at, chain } = this.#deps;
    const value = new Uint8Array(randomBytes(16));
    const one: Value = {
      value, until: at.now() + CODE_FOR,
      listening: this.#deps.pairing.listen({
        root: { qr: value }, takes: ['person'], places: 1, me: { key: at.me, sign: (text) => at.sign(text) }, who: () => ({ id: at.root, chain: chain() }),
        admit: async (asked, mine) => (one.over ? 'ended' : admit(one, asked, mine)), back: (note) => this.back(note), changed: () => {}, came: () => {},
        over: ({ q }) => { if (this.#tap?.q === q) this.#tap.say(); this.#settle(q, { no: 'ended' }); },
      }).then((listening) => { if (this.#stopped) listening.close(); else this.#open.add(listening); return listening; }),
    };
    one.listening.catch(() => {}); // whoever asks for the text hears of it
    one.ends = this.#later(() => this.#drop(one), CODE_FOR);
    return one;
  }

  async #text({ listening, value }: Value): Promise<string> {
    await listening;
    const fingerprint = new Uint8Array(createHash('sha256').update(fromB64url(this.#deps.at.me)).digest());
    return qrText({ want: 'person', fingerprint, value: own(value), at: this.#deps.places() });
  }

  /** Somebody proved it: nobody else comes in with it. */
  #use(one: Value): void {
    this.#forget(one);
    this.#later(() => this.#shut(one), LINGERS);
  }
  #drop(one: Value): void {
    if (one.over) return;
    this.#forget(one);
    this.#shut(one);
  }
  #forget(one: Value): void {
    one.over = true;
    this.#clear(one.ends);
    this.#clear(one.closes);
    if (this.#code === one) this.#code = undefined;
    if (this.#link === one) this.#link = undefined;
  }
  #shut(one: Value): void { void one.listening.then((listening) => { this.#open.delete(listening); listening.close(); }, () => {}); }

  #later(work: () => void, ms: number): Timer {
    const timer = this.#deps.timers.set(() => { this.#timers.delete(timer); work(); }, ms);
    this.#timers.add(timer);
    return timer;
  }
  #clear(timer: Timer | undefined): void {
    if (timer === undefined) return;
    this.#deps.timers.clear(timer);
    this.#timers.delete(timer);
  }
}
