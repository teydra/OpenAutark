// This device asks a person to be friends (29.12.2026): by their nine digits, with four that are shown here and typed there, or by a
// code or copied link of theirs. It runs over the public relays and the own network at once (runtime/devices/typed.ts).
// - One question at a time; a new one ends the one before.
// - What went wrong stays on the screen until it was seen (`stop`). A code that nobody answers for a minute is over: whoever shows
//   one is there. By number it takes the whole five minutes, because they may still have to open Autark.
// Owns: this question and how it ended. Never: the proof (shared/link/typed), the row it leaves (befriend.ts).

import { createHash } from 'node:crypto';
import { WorkforceError } from '../../../shared/errors.ts';
import type { Qr } from '../../../shared/link/find/links.ts';
import type { Plain } from '../../../shared/link/find/messages.ts';
import { REQUEST_FOR } from '../../../shared/link/typed/rules.ts';
import type { AskerEnd, AskerSpec } from '../../../shared/link/typed/asker.ts';
import type { FriendAdding, FriendRow, FriendStop } from '../../../shared/model/friends.ts';
import { standingOf } from '../../../shared/person/index.ts';
import { fromB64url } from '../../devices/keys.ts';
import { newDigits, type Asking, type Pairing } from '../../devices/typed.ts';
import type { Timers } from '../../flow/timers.ts';
import type { NearFind } from '../joining.ts';
import type { FriendsAt } from './at.ts';
import { befriend, roomFor, theirList } from './befriend.ts';

/** From the end of one look for places on the own network to the next. */
const PLACES_MS = 5_000;
const SCAN_MS = 60_000;

export interface AddingDeps {
  at: FriendsAt;
  pairing: Pick<Pairing, 'ask'>;
  /** The own nine digits. */
  number(): Promise<string>;
  name(): string;
  /** The entries that show this device in this person's list (speaker.ts, `way`). */
  chain(): Plain[];
  near?: NearFind;
  timers: Timers;
  /** Somebody new, or once more. */
  added(row: FriendRow): void;
}

interface One { state: FriendAdding; asking?: Asking; found?: true; timers: Set<ReturnType<Timers['set']>> }
const STOPS: Record<Exclude<Extract<AskerEnd, { ok: false }>['why'], 'stopped'>, FriendStop> =
  { silent: 'silent', late: 'late', wrong: 'wrong', declined: 'declined', busy: 'busy', ended: 'ended', broken: 'ended' };

export class Adding {
  readonly #deps: AddingDeps;
  #one: One | undefined;
  constructor(deps: AddingDeps) { this.#deps = deps; }

  get state(): FriendAdding | undefined { return this.#one?.state; }
  /** Somebody is being asked right now. */
  get runs(): boolean { return !!this.#one && !this.#one.state.stop; }

  async ask(to: { number: string } | { qr: Qr }): Promise<void> {
    const { at, pairing, number, name, chain, near } = this.#deps;
    this.stop();
    const until = at.now() + REQUEST_FOR;
    const digits = 'number' in to ? newDigits() : undefined;
    const one: One = this.#one = { state: { ...(digits ? { digits } : { scanned: true as const }), until }, timers: new Set() };
    const ours = 'number' in to ? to.number === await number() : this.#isOwn(to.qr);
    if (this.#one !== one) return;
    if (ours) { this.#over(one, 'own'); return; }
    if (!roomFor(at)) { this.stop(); throw new WorkforceError('conflict', 'No more friends fit here.'); }
    at.changed();
    try {
      const asking = await pairing.ask({
        to: 'number' in to ? { number: to.number, digits: digits! } : { qr: to.qr.value, fingerprint: to.qr.fingerprint },
        ...('qr' in to ? { places: to.qr.at } : {}), want: 'person', kind: 'pc', me: { key: at.me, sign: (text) => at.sign(text) },
        about: { name: name(), id: at.root, chain: chain() }, found: () => { one.found = true; },
        keep: async (done, on) => this.#keep(one, done, on),
      });
      if (this.#one !== one) { asking.stop(); return; }
      one.asking = asking;
      void asking.end.then((end) => { this.#ended(one, end); });
    } catch (error) {
      if (this.#one === one) this.stop();
      throw error instanceof WorkforceError ? error : new WorkforceError('unavailable', 'This device could not ask now. Check the connection and try again.', { cause: error });
    }
    if ('number' in to) { if (near) this.#look(one, to.number, near); }
    else this.#later(one, () => { if (!one.found) this.#over(one, 'silent'); }, SCAN_MS);
  }

  /** The person ends it, or has seen how it ended. */
  stop(): void {
    const one = this.#one;
    if (!one) return;
    this.#one = undefined;
    this.#still(one);
    this.#deps.at.changed();
  }

  async #keep(one: One, done: Parameters<AskerSpec['keep']>[0], { taker }: Parameters<AskerSpec['keep']>[1]): ReturnType<AskerSpec['keep']> {
    const { at, added } = this.#deps;
    if (this.#one !== one) throw new Error('This question was taken back.');
    const came = { id: taker.id, key: taker.key, name: done.name, list: done.list, ...(done.note ? { theirs: done.note } : {}) };
    const list = theirList(at, came);
    if (!list || !roomFor(at, taker.id)) throw new Error('Nobody who can be added.');
    const { row, mine } = befriend(at, came, list);
    added(row);
    return { w: 'done', note: mine };
  }

  #ended(one: One, end: AskerEnd): void {
    if (this.#one !== one) return;
    if (end.ok) this.stop(); else if (end.why !== 'stopped') this.#over(one, STOPS[end.why]);
  }

  #over(one: One, stop: FriendStop): void {
    if (this.#one !== one || one.state.stop) return;
    one.state = { ...(one.state.scanned ? { scanned: true } : {}), until: one.state.until, stop };
    this.#still(one);
    this.#deps.at.changed();
  }

  #still(one: One): void {
    for (const timer of one.timers) this.#deps.timers.clear(timer);
    one.timers.clear();
    one.asking?.stop();
  }

  /** Where somebody of that number listens in the own network, again and again: they may open Autark only now. */
  #look(one: One, number: string, near: NearFind): void {
    if (this.#one !== one || one.state.stop) return;
    void near({ number }, undefined, (place) => { if (this.#one === one) one.asking?.at(place); }).catch(() => {})
      .then(() => { this.#later(one, () => this.#look(one, number, near), PLACES_MS); });
  }

  #later(one: One, work: () => void, ms: number): void {
    if (this.#one !== one || one.state.stop) return;
    const timer = this.#deps.timers.set(() => { one.timers.delete(timer); work(); }, ms);
    one.timers.add(timer);
  }

  /** The code of another device of this person: that one shows it for somebody else. */
  #isOwn({ fingerprint }: Qr): boolean {
    const own = this.#deps.at.own();
    const print = Buffer.from(fingerprint);
    return !!own && [...standingOf(own).ever].some((key) => createHash('sha256').update(fromB64url(key)).digest().equals(print));
  }
}
