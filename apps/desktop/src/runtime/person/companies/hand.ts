// The speaker hears taps on its own lines. The line's turn never waits for a company to start.
// Owns: one load per peer and the final check before sending. Never: admits anyone to a company itself.

import type { Timers } from '../../flow/timers.ts';
import type { No } from '../../remote/load-check.ts';
import type { PcGrant } from '../../remote/profile-pc.ts';
import type { News, Told } from '../talk.ts';
import { askOk, type Load } from './ask.ts';

/** The answer of the company itself. `undo` is its ticket. */
export interface Given extends PcGrant { undo?: string }
/** `label` and `undo` were settled before the place was written: afterwards the company may not be readable for a moment. */
export interface Handed extends PcGrant { label: string; undo?(): Promise<unknown> }
export interface HandDeps {
  timers: Timers;
  me(): string | undefined;
  nonce(peer: string): string | undefined;
  trusts(peer: string): boolean;
  claim(peer: string): boolean;
  fresh(peer: string): Promise<News>;
  /** `full`: this device cannot remember one more tie, so the company writes no place and says how else to get in. */
  give(load: Load, current: () => boolean, full: boolean): Promise<No | Handed>;
  /** Undefined: no room. Otherwise it is kept until released. */
  reserve(load: Load): (() => void) | undefined;
  remember(load: Load): boolean;
  /** Written before the pass goes out, as unconfirmed. False: it does not stand on the disk. */
  notice(load: Load, label: string, silent: string[]): boolean;
  /** The receipt: the notice of exactly this load is confirmed. False: not now. */
  settle(load: Load): boolean;
  send(peer: string, kind: string, body: object): boolean;
  hold(): () => void;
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

  /** Queued on a line does not mean applied. Only the asker, still on that line, can confirm it. */
  taken({ from, body, ask }: Told): void {
    const sent = this.#seen.get(from)?.sent;
    const id = (body as { id?: unknown } | null)?.id;
    const load = ask || typeof id !== 'string' ? undefined : sent?.get(id);
    const d = this.#deps;
    if (!load || !d.trusts(from) || d.me() !== load.holder || d.nonce(from) !== load.n || d.claim(from)) return;
    if (d.settle(load)) sent!.delete(load.id); // otherwise the next receipt does it: the asker sends a few
  }

  async hear({ from, body, ask }: Told): Promise<void> {
    const d = this.#deps;
    if (ask || this.#closed || !d.trusts(from)) return;
    const me = d.me();
    const load = me && askOk(body, from, me, (body as Load | null)?.company ?? '', d.nonce(from));
    if (!load) return;
    const { id, n } = load;
    const current = () => !this.#closed && d.trusts(from) && d.me() === me && d.nonce(from) === n;
    const wanted = () => current() && !d.claim(from);
    const no = (why: No): boolean => {
      if (!current()) return true;
      // The company code must not go out after a warning, either.
      const { reason, code, above, at }: No = d.claim(from) ? { reason: 'claim' } : why;
      return d.send(from, 'no', { id, reason, code, above, at });
    };
    const pause = () => new Promise<void>((resume) => d.timers.set(resume, 300));
    const reply = async (why: No) => {
      for (let attempt = 0; attempt < TRIES; attempt++) {
        if (no(why)) return;
        await pause();
      }
    };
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
    const done = d.hold();
    let timer: ReturnType<Timers['set']> | undefined;
    let release: (() => void) | undefined;
    const wait = () => {
      if (!current()) return;
      d.send(from, 'wait', { id });
      timer = d.timers.set(wait, WAIT_MS);
    };
    try {
      wait();
      const { silent } = await d.fresh(from);
      if (!current()) return;
      if (d.claim(from)) { await reply({ reason: 'claim' }); return; }
      release = d.reserve(load);
      // The ticket is taken only after the company starts, while the very same line is still wanted.
      const answer = await d.give(load, wanted, !release);
      if ('reason' in answer) { await reply(answer); return; }
      let noted = false, sent = false;
      try {
        if (!wanted() || !d.remember(load)) return;
        // A load immediately after the first snapshot and wait can meet the line's plain-message pace.
        for (let attempt = 0; attempt < TRIES; attempt++) {
          if (!wanted()) return;
          // On disk first: a lost line, a restart or a silent asker must not hide who got the company. Never a "no" for a
          // busy file: the place is written, and the asker must not take its key to another holder.
          noted ||= d.notice(load, answer.label, silent);
          if (noted && d.send(from, 'loaded', { id, grant: answer.grant, holder: answer.holder })) {
            sent = true;
            seen.sent.set(id, load);
            return;
          }
          await pause();
        }
      } finally {
        // Never undo an existing link, or a retry on another live line. A broken connection alone is not a removal.
        const { undo, label } = answer;
        const out = () => !d.trusts(from) || d.claim(from);
        for (let left = TRIES; !sent && undo && out(); await pause()) {
          try { await undo(); break; } catch (error) {
            if (--left) continue;
            // The place stands and nothing takes it back any more: then the person at least reads who has it.
            if (!noted) d.notice(load, label, silent);
            throw error;
          }
        }
      }
    } finally {
      if (timer !== undefined) d.timers.clear(timer);
      release?.();
      this.#busy.delete(from);
      done();
    }
  }
}
