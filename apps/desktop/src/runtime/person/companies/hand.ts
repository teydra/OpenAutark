// The speaker hears taps on its own lines. The line's turn never waits for a company to start.
// Owns: one load per peer and the final check before sending. Never: admits anyone to a company itself.

import type { Logger } from '../../contracts.ts';
import { errorText } from '../../devices/basics.ts';
import type { Timers } from '../../flow/timers.ts';
import type { No } from '../../remote/load-check.ts';
import type { PcGrant } from '../../remote/profile-pc.ts';
import type { News, Told } from '../talk.ts';
import { askOk, type Load } from './ask.ts';

/** The answer of the company itself. `undo` is its ticket. */
export interface Given extends PcGrant { undo?: string }
/** `undo` was settled before the place was written: afterwards the company may not be readable for a moment. */
export interface Handed extends PcGrant { undo?(): Promise<unknown> }
/** Around the company's answer: `begin` right before it can write a place, `none` once it surely wrote none. */
export interface Place { begin(label: string): Promise<boolean>; none(): void }
export interface HandDeps {
  timers: Timers;
  me(): string | undefined;
  nonce(peer: string): string | undefined;
  trusts(peer: string): boolean;
  claim(peer: string): boolean;
  fresh(peer: string): Promise<News>;
  /** `full`: this device cannot remember one more tie, so the company writes no place and says how else to get in. */
  give(load: Load, current: () => boolean, full: boolean, place: Place): Promise<No | Handed>;
  /** Undefined: no room. Otherwise it is kept until released. */
  reserve(load: Load): (() => void) | undefined;
  remember(load: Load): boolean;
  /** Written before the company can add the device, as unconfirmed and not said yet. False: it does not stand on the disk. */
  notice(load: Load, label: string, silent: string[]): boolean;
  /** Whether that notice `stands` and is said, or goes. False: not now. */
  end(load: Load, stands: boolean): boolean;
  /** The receipt: the notice of exactly this load is confirmed. False: not now. */
  settle(load: Load): boolean;
  send(peer: string, kind: string, body: object): boolean;
  hold(): () => void;
  /** Never a key or a name. */
  log: Pick<Logger, 'info' | 'warn'>;
}

const WAIT_MS = 15_000;
const TRIES = 4;
const LIMIT = 128;

export class Hand {
  readonly #deps: HandDeps;
  readonly #busy = new Map<string, Load>();
  /** What each device asked for on its line now, and by request what went out there and waits for its receipt. */
  readonly #seen = new Map<string, { n: string; wishes: Map<string, string>; sent: Map<string, Load> }>();
  #closed = false;
  constructor(deps: HandDeps) { this.#deps = deps; }
  stop(): void { this.#closed = true; this.#seen.clear(); }

  #pause(): Promise<void> { return new Promise((resume) => { this.#deps.timers.set(resume, 300); }); }
  async #tries(step: () => boolean): Promise<boolean> {
    for (let left = TRIES; !step(); await this.#pause()) if (!--left || this.#closed) return false;
    return true;
  }

  /** Queued on a line does not mean applied. Only the asker, still on that line, can confirm it. */
  async taken({ from, body, ask }: Told): Promise<void> {
    const sent = this.#seen.get(from)?.sent;
    const id = (body as { id?: unknown } | null)?.id;
    const load = ask || typeof id !== 'string' ? undefined : sent?.get(id);
    const d = this.#deps;
    if (!load || !d.trusts(from) || d.me() !== load.holder || d.nonce(from) !== load.n || d.claim(from)) return;
    if (await this.#tries(() => d.settle(load))) sent!.delete(load.id); // the receipt may be the only one that comes
  }

  async hear({ from, body, ask }: Told): Promise<void> {
    const d = this.#deps;
    if (ask || this.#closed || !d.trusts(from)) return;
    const me = d.me();
    const load = me && askOk(body, from, me, (body as Load | null)?.company ?? '', d.nonce(from));
    if (!load) { d.log.info('a tap on another device did not fit its line'); return; }
    d.log.info('a tap on another device asks for a company');
    const { id, n } = load;
    const current = () => !this.#closed && d.trusts(from) && d.me() === me && d.nonce(from) === n;
    const wanted = () => current() && !d.claim(from);
    const no = (why: No): boolean => {
      if (!current()) return true;
      // The company code must not go out after a warning, either.
      const { reason, code, above, at }: No = d.claim(from) ? { reason: 'claim' } : why;
      if (!d.send(from, 'no', { id, reason, code, above, at })) return false;
      d.log.info('a tap on another device got no company', { reason });
      return true;
    };
    const reply = (why: No) => this.#tries(() => no(why));
    const other = this.#busy.get(from);
    if (other) {
      // An identical message is already waiting for this answer. No second ticket, no second grant.
      if (other.id !== id || other.n !== n) no({ reason: 'busy' });
      return;
    }
    const before = this.#seen.get(from);
    const seen = before?.n === n ? before : { n, wishes: new Map<string, string>(), sent: new Map<string, Load>() };
    const { wishes } = seen;
    const prior = wishes.get(id);
    const wish = load.sig + ':' + load.ref; // the ref is covered by the tie, not by sig
    if (prior !== undefined && prior !== wish) return;
    if (!prior && wishes.size >= LIMIT) { no({ reason: 'busy' }); return; }
    wishes.set(id, wish);
    this.#seen.set(from, seen);
    if (d.claim(from)) { no({ reason: 'claim' }); return; }

    this.#busy.set(from, load);
    let done: (() => void) | undefined;
    let timer: ReturnType<Timers['set']> | undefined;
    let release: (() => void) | undefined;
    // On disk before the place is written: a crash, a lost line or a silent asker must not hide who got the company.
    let open = false, stands = false;
    let silent: string[] = [];
    const place: Place = {
      begin: async (label) => {
        open = true;
        return stands = await this.#tries(() => d.notice(load, label, silent));
      },
      none: () => { stands = false; },
    };
    const wait = () => {
      if (!current()) return;
      d.send(from, 'wait', { id });
      timer = d.timers.set(wait, WAIT_MS);
    };
    try {
      done = d.hold();
      wait();
      ({ silent } = await d.fresh(from));
      if (!current()) { d.log.info('a tap on another device lost its line'); return; }
      if (d.claim(from)) { await reply({ reason: 'claim' }); return; }
      release = d.reserve(load);
      // The ticket is taken only after the company starts, while the very same line is still wanted.
      const answer = await d.give(load, wanted, !release, place);
      if ('reason' in answer) { stands = false; await reply(answer); return; }
      let sent = false;
      try {
        if (!wanted() || !d.remember(load)) return;
        // A load immediately after the first snapshot and wait can meet the line's plain-message pace.
        for (let attempt = 0; attempt < TRIES; attempt++) {
          if (!wanted()) return;
          if (d.send(from, 'loaded', { id, grant: answer.grant, holder: answer.holder })) {
            sent = true;
            d.log.info('a tap on another device got its company');
            seen.sent.set(id, load);
            return;
          }
          await this.#pause();
        }
      } finally {
        if (!sent) d.log.info('a tap on another device was gone before its company went out');
        // Never undo an existing link, or a retry on another live line. A broken connection alone is not a removal.
        const { undo } = answer;
        if (!undo) stands = sent;
        const out = () => !d.trusts(from) || d.claim(from);
        for (let left = TRIES; !sent && undo && out(); await this.#pause()) {
          try { await undo(); stands = false; break; } catch (error) { if (!--left) throw error; }
        }
      }
    } catch (error) {
      d.log.warn('a tap on another device broke off', { error: errorText(error) });
      if (!stands) await reply({ reason: 'busy' }); // surely no place: the asker tries again. Never a no while one can stand
    } finally {
      if (timer !== undefined) d.timers.clear(timer);
      try {
        if (open) await this.#tries(() => d.end(load, stands)); // if all fail, the notice shows by itself after a while
      } finally {
        release?.();
        this.#busy.delete(from);
        done?.();
      }
    }
  }
}
