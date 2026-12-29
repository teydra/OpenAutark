// New devices of the person that ask without the server, at a device that is in (My ID, 29.12.2026): by the nine digits and the four
// that are typed here, by the QR code on the screen, or by the link copied from it. All three run over the public relays and the
// own network at once (runtime/devices/typed.ts), and none of them needs a word of the server.
// Owns: the number, the code and the link that are listened to, the one request that is shown, the tap for a copied link, and that
// a right proof is let in. Never: the proof (shared/link/typed), requests through the server (desk.ts), who may press (service.ts).

import { randomBytes } from 'node:crypto';
import { own, utf8 } from '../../../shared/bytes.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { qrText } from '../../../shared/link/find/links.ts';
import type { Plain } from '../../../shared/link/find/messages.ts';
import type { Asked, DeskSpec } from '../../../shared/link/typed/desk.ts';
import { digitsSecret } from '../../../shared/link/typed/proof.ts';
import { CODE_FOR, isDigits, REQUEST_FOR } from '../../../shared/link/typed/rules.ts';
import type { MyDeviceKind } from '../../../shared/model/my-id.ts';
import type { Add } from '../../../shared/person/index.ts';
import type { Clock } from '../../contracts.ts';
import { fromB64url } from '../../devices/keys.ts';
import type { Listening, Pairing, Root } from '../../devices/typed.ts';
import { bothOf, type Twins } from '../../devices/typed-twins.ts';
import type { Timers } from '../../flow/timers.ts';
import type { Door } from '../friends/asked.ts';
import { cardOf, type Card } from '../notes.ts';
import type { SaidLine } from '../said.ts';
import type { Speaker } from '../speaker.ts';
import type { AgentEntered, DeskState, Entered } from './desk-types.ts';
import type { Tries } from './tries.ts';

export interface TakingDeps {
  pairing: Pick<Pairing, 'listen'>;
  speaker: Pick<Speaker, 'letIn' | 'give' | 'way' | 'sign'>;
  root: string;
  /** This device's key. */
  me: string;
  number: string;
  tries: Tries;
  twins: Twins;
  clock: Clock;
  timers: Timers;
  card(): Card;
  /** Where the own network finds this device, `ip:port`. */
  places(): string[];
  /** Who deals with a person who asks under the same number. Absent: only devices are heard. */
  friends?: Door;
  events: { changed(): void; ring(kind: MyDeviceKind): void; came(add: Add, card: Card | undefined): void };
}

type Admit = DeskSpec['admit'];
type Timer = ReturnType<Timers['set']>;
/** The secret of a code or a link; it lets in one device. */
interface Value { value: Uint8Array; listening: Promise<Listening>; until?: Timer; closes?: Timer; over?: true }
/** Yes, no, or the other side is gone. */
interface Tap { q: string; kind: MyDeviceKind; name?: string; until: number; say(yes?: boolean): void }

/** How long the code still counts after its view was closed. */
const STAYS = 5 * 60_000;
/** A used value is listened to a little longer: the new device may not have heard the answer. */
const LINGERS = 60_000;

export class Taking {
  readonly #deps: TakingDeps;
  #typed: Listening | undefined;
  #code: Value | undefined;
  #link: Value | undefined;
  #tap: Tap | undefined;
  readonly #open = new Set<Listening>();
  readonly #timers = new Set<Timer>();
  /** When a request came: what the person said to an agent before that is not about it. */
  readonly #came = new Map<string, number>();
  /** Who waits here for how a request ends. */
  readonly #ends = new Map<string, (end: Entered | Error) => void>();
  #stopped = false;

  constructor(deps: TakingDeps) {
    this.#deps = deps;
    const { tries, twins, clock, events, friends } = deps;
    const person = (asked: Asked): Door | undefined => (asked.want === 'person' ? friends : undefined);
    void this.#listen({ number: deps.number, whose: 'person' }, {
      admit: async (asked, mine, { session }) => person(asked)?.admit(asked, mine) ?? this.#admit(asked, mine, session.join),
      came: (asked) => {
        const door = person(asked);
        if (door) { door.came(asked, () => this.#typed?.desk); return; }
        this.#came.set(asked.q, clock.now());
        const before = twins.rang(bothOf(asked));
        twins.came(bothOf(asked));
        if (!tries.quiet && !before) events.ring(asked.kind);
      },
      over: (asked, end) => {
        const door = person(asked);
        if (door) { door.over(asked, end); return; }
        this.#came.delete(asked.q);
        if (this.#stopped) return;
        if (end.ok) { tries.agentsMay(); tries.loud(); } else tries.miss();
        twins.ended(bothOf(asked), end.ok || (end.why !== 'gone' && end.why !== 'late'));
        // Heard only after right digits (#enter), so it must not say that they were wrong.
        this.#settle(asked.q, new WorkforceError('unavailable', 'The new device did not finish. Tap New numbers on it.'));
      },
      ...(friends ? { takes: ['device', 'person'] as const, back: (note: Parameters<Door['back']>[0]) => friends.back(note) } : {}),
    }).then((listening) => { this.#typed = listening; }, () => {});
  }

  /** The one request the person sees. The others wait behind it, and one on the own network goes first. */
  state(): DeskState | undefined {
    const tap = this.#tap;
    if (tap) return { count: 1, kind: tap.kind, until: tap.until, tap: { id: tap.q, ...(tap.name ? { name: tap.name } : {}) } };
    const one = this.#first;
    if (!one) return undefined;
    return {
      count: 1, kind: one.kind, until: (this.#came.get(one.q) ?? this.#deps.clock.now()) + REQUEST_FOR, digits: 4, left: one.left,
      ...(one.lane === 'internet' && this.#typed!.desk.crowded ? { full: true } : {}), ...(this.#deps.tries.quiet ? { quiet: true } : {}),
    };
  }

  /** Which request the typed digits are for; another one in its place does not get them. */
  get entry(): { group: string; checking?: true } | undefined {
    const one = this.#first;
    return one && { group: one.q, ...(one.checking || one.proven ? { checking: true } : {}) };
  }

  async enter(digits: string): Promise<Entered> {
    const one = this.#meant(digits);
    if (!one) return { no: 'none' };
    this.#deps.tries.agentsMay();
    return this.#enter(one, digits);
  }

  /** An agent enters four digits that the person said to it in this line. */
  async agentEnters(digits: string, line: SaidLine): Promise<AgentEntered> {
    const { tries } = this.#deps;
    const one = this.#meant(digits);
    if (tries.onlyTyped) return { no: 'typed' };
    if (!one) return { no: line.used ? 'unsaid' : 'none' };
    if (line.used || (this.#came.get(one.q) ?? Infinity) >= line.at) return { no: 'unsaid' };
    // Written down first, so the count holds when this device is switched off in between.
    if (!tries.miss(true)) throw new WorkforceError('unavailable', 'This device could not write to its disk. Try again.');
    line.used = true;
    const entered = await this.#enter(one, digits);
    if ('no' in entered && (entered.no === 'none' || entered.no === 'full')) { tries.unmiss(); delete line.used; }
    return entered;
  }

  /** The person says no to the one that is shown. */
  decline(): void {
    if (this.#tap) { this.#tap.say(false); return; }
    const one = this.#first;
    if (one) this.#typed!.desk.decline(one.q);
    this.#deps.events.changed();
  }

  /** The answer to 'Add this phone as your own?', for who came with a copied link. */
  async answer(id: string, yes: boolean): Promise<Entered> {
    const tap = this.#tap;
    if (tap?.q !== id) return { no: 'none' };
    const end = this.#end(id);
    tap.say(yes);
    return end;
  }

  /** What the open view shows. The same value until a device came in with it, so a screen may ask at every change. */
  async code(): Promise<string> {
    const { tries, events } = this.#deps;
    const { quiet } = tries;
    tries.loud(); // the person is here
    this.#code ??= this.#value(async (one, asked, mine, join) => { this.#use(one); return this.#admit(asked, mine, join); });
    this.#clear(this.#code.closes);
    delete this.#code.closes;
    if (quiet) events.changed();
    return this.#text(this.#code);
  }

  codeClosed(): void {
    const code = this.#code;
    if (code && code.closes === undefined) code.closes = this.#later(() => this.#drop(code), STAYS);
  }

  /** A link has a value of its own: it can be passed on, so who comes with it needs a tap here. */
  async link(): Promise<string> {
    this.#link ??= this.#value(async (one, asked, mine, join) => {
      if (this.#tap) return 'ended';
      const yes = await this.#ask(asked, mine.dev);
      if (yes === undefined || this.#stopped) return 'ended';
      this.#use(one);
      if (yes) return this.#admit(asked, mine, join);
      this.#settle(asked.q, { no: 'none' });
      return 'declined';
    });
    return this.#text(this.#link);
  }

  stop(): void {
    if (this.#stopped) return;
    this.#stopped = true;
    this.#tap?.say();
    for (const listening of this.#open) listening.close();
    for (const timer of this.#timers) this.#deps.timers.clear(timer);
    for (const q of [...this.#ends.keys()]) this.#settle(q, { no: 'none' });
  }

  // ---------------------------------------------------------------- what is typed

  get #first(): Asked | undefined { return this.#typed?.desk.list().find(({ want }) => want === 'device'); }

  #meant(digits: string): Asked | undefined {
    if (!isDigits(digits)) throw new WorkforceError('bad_request', 'Type the four digits the new device shows.');
    return this.#first;
  }

  async #enter({ q }: Asked, digits: string): Promise<Entered> {
    const { desk } = this.#typed!;
    const end = this.#end(q);
    end.catch(() => {}); // after wrong digits nobody waits for it
    const said = await desk.enter(q, digitsSecret(digits));
    if (said === 'right') return end;
    this.#ends.delete(q);
    this.#deps.events.changed();
    if (said === 'wrong') return { no: 'no-match', left: desk.list().find((one) => one.q === q)?.left ?? 0 };
    return { no: ({ over: 'scan', crowded: 'full', gone: 'none' } as const)[said] };
  }

  async #end(q: string): Promise<Entered> {
    const end = await new Promise<Entered | Error>((resolve) => { this.#ends.set(q, resolve); });
    if (end instanceof Error) throw end;
    return end;
  }

  #settle(q: string, end: Entered | Error): void {
    this.#ends.get(q)?.(end);
    this.#ends.delete(q);
  }

  // ---------------------------------------------------------------- who proved it

  async #admit(asked: Asked, mine: Parameters<Admit>[1], join: string): ReturnType<Admit> {
    const { speaker, events, card } = this.#deps;
    if (this.#stopped) return 'ended';
    const fails = (why: Error): 'busy' => { this.#settle(asked.q, why); return 'busy'; };
    let add: ReturnType<Speaker['letIn']>;
    try { add = speaker.letIn({ key: mine.key, join, sig: mine.joinSig ?? '' }); } catch (error) { return fails(error as Error); } // the record cannot be written at the moment
    if (add === 'deep') return fails(new WorkforceError('conflict', 'This device can let in no more devices. Type the digits on another one of yours.'));
    if (add === 'full') return fails(new WorkforceError('conflict', 'This My ID holds as many devices as it can.'));
    if (typeof add === 'string' && add !== 'known') return 'ended';
    const given = speaker.give(mine.key);
    if (!given || !('list' in given)) return 'ended';
    const other = cardOf(mine.dev);
    if (typeof add !== 'string') events.came(add, other);
    this.#settle(asked.q, { ok: true, key: mine.key, kind: other?.kind ?? asked.kind, ...(other ? { name: other.name } : {}) });
    events.changed();
    return { dev: { ...card(), pub: this.#deps.me }, list: given.list as unknown as Plain[] };
  }

  #ask({ q, kind }: Asked, dev: unknown): Promise<boolean | undefined> {
    const { clock, events, tries } = this.#deps;
    return new Promise((resolve) => {
      const known = cardOf(dev);
      const tap: Tap = {
        q, kind, ...(known ? { name: known.name } : {}), until: clock.now() + REQUEST_FOR,
        say: (yes) => {
          if (this.#tap !== tap) return;
          this.#tap = undefined;
          this.#clear(timer);
          resolve(yes);
          events.changed();
        },
      };
      const timer = this.#later(() => tap.say(), REQUEST_FOR);
      this.#tap = tap;
      events.changed();
      if (!tries.quiet) events.ring(kind);
    });
  }

  // ---------------------------------------------------------------- what is listened to

  async #listen(root: Root, on: Pick<DeskSpec, 'admit' | 'came' | 'over'> & Partial<Pick<Parameters<Pairing['listen']>[0], 'takes' | 'back'>>): Promise<Listening> {
    const { pairing, speaker, root: id, me, events } = this.#deps;
    const listening = await pairing.listen({
      root, takes: ['device'], places: 1, me: { key: me, sign: (text) => speaker.sign(utf8(text), 'now') },
      who: () => ({ id, chain: [...speaker.way() ?? []] as unknown as Plain[] }), changed: () => { if (!this.#stopped) events.changed(); }, ...on,
    });
    if (this.#stopped) listening.close(); else this.#open.add(listening);
    return listening;
  }

  #value(admit: (one: Value, asked: Asked, mine: Parameters<Admit>[1], join: string) => ReturnType<Admit>): Value {
    const value = new Uint8Array(randomBytes(16));
    const one: Value = {
      value,
      listening: this.#listen({ qr: value }, {
        admit: async (asked, mine, { session }) => (one.over ? 'ended' : admit(one, asked, mine, session.join)),
        came: () => {},
        over: ({ q }) => { if (this.#tap?.q === q) this.#tap.say(); this.#settle(q, { no: 'none' }); },
      }),
    };
    one.listening.catch(() => {}); // whoever asks for the text hears of it
    one.until = this.#later(() => { this.#drop(one); this.#deps.events.changed(); }, CODE_FOR);
    return one;
  }

  async #text({ listening, value }: Value): Promise<string> {
    await listening;
    const hash = await crypto.subtle.digest('SHA-256', own(fromB64url(this.#deps.me)));
    return qrText({ want: 'device', fingerprint: new Uint8Array(hash), value: own(value), at: this.#deps.places() });
  }

  /** Somebody proved it: nobody else comes in with it, and an open view gets a fresh one. */
  #use(one: Value): void {
    this.#forget(one);
    this.#later(() => this.#shut(one), LINGERS);
    this.#deps.events.changed();
  }

  #drop(one: Value): void {
    if (one.over) return;
    this.#forget(one);
    this.#shut(one);
  }

  #forget(one: Value): void {
    one.over = true;
    this.#clear(one.until);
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
