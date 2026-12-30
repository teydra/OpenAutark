// From a hello to one direct connection (29.12.2026). Both sides say hello, one offers, the other answers; what comes of it is the
// app's: it makes the SDPs, opens the channel and checks who is there. Use:
//   const tries = new Tries(way, { role: 'smaller', dial, answer, failed });
//   way's read: (message) => { tries.read(message); words.read(message); }
//   dial: async (one, exchange) => { const socket = await rtc.dial(exchange); await handshake(socket); if (!one.done()) socket.close(); }
// `one.done()` is the only word for success. Without it a try ends by itself 10 s after its last step, and `failed` hears of it.
// Try 1 is direct. For try 2 the app has two logins at a PC that passes on and calls `second`.
// Owns: which try runs, its numbers and its time, that only a checked SDP passes in or out. Never: WebRTC, the handshake, when to
// knock, where the logins come from.

import { hex, random } from '../../bytes.ts';
import { checkSdp, fitSdp } from '../sdp-check.ts';
import { isElsewhere, placeKind } from './address.ts';
import type { Answer, Hello, Message, Offer, Pass } from './messages.ts';
import type { Way } from './way.ts';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const STEP_FOR = 10 * SECOND;
/** A hello keeps its number for the 30 s of a knock; after that a new knock has a new one. */
const SAME_FOR = 40 * SECOND;
const MOST_GUESTS = 32;
/** Tries begun a minute: each costs the app a WebRTC connection, and whoever holds the root can ask for them. */
const MOST_BEGUN = 16;
const MOST_BEGUN_AS_HOST = 40;
const REMEMBERED = 64;
/** The newest relay list this version knows (relays-v1.json). */
const RELAYS = 1;

/** Who offers: a phone to its PC `offers`, the PC `answers`; two of a kind: the `smaller` number. A link has a `host` and `guest`s. */
export type Role = 'offers' | 'answers' | 'smaller' | 'host' | 'guest';

export interface Try {
  /** The number of the other side's run. */
  readonly f: string;
  /** 1: direct. 2: through a PC that passes on, with `pass`. */
  readonly attempt: 1 | 2;
  /** The other side's own addresses, to dial beside this try. A host gets none: anybody with the link could send it anywhere. */
  readonly a: readonly string[];
  /** This side's login at the PC that passes on. */
  readonly pass: Pass | undefined;
  /** The connection stands and the other side proved who it is. False: too late, this try is over; close the connection. */
  done(): boolean;
  /** Runs when it is over, whether it succeeded or not. */
  onEnd(run: () => void): void;
}

export interface TriesSpec {
  role: Role;
  /** This side's own addresses, the best first; those nobody else could dial are left out here. */
  addresses?(): string[];
  /** A try began: the moment to dial `one.a` too. */
  began?(one: Try): void;
  /** Make an offer, give it to `exchange`, get the other side's answer. Rejects when the try ends before. */
  dial(one: Try, exchange: (sdp: string) => Promise<string>): Promise<unknown>;
  /** Make the answer to this offer. */
  answer(one: Try, offer: string): Promise<string>;
  /** Not reached. After try 1 the moment for `second`, if there are logins. */
  failed?(one: Try): void;
}

/** This side's number in a try, the same in all its messages, and its logins: the first for itself, the second for the other. */
interface Own { n: string; at: number; logins: readonly [Pass, Pass] | undefined }
type Awaits = 'offer' | 'answer' | 'nothing';

/** What a message may hold: up to 4, at most 2 of them IPv6. */
function dialable(all: readonly string[]): string[] {
  let six = 0;
  return [...new Set(all)].filter((one) => { const kind = placeKind(one); return kind && isElsewhere(one) && (kind === 4 || ++six <= 2); }).slice(0, 4);
}

class Run implements Try {
  readonly f: string;
  readonly own: Own;
  /** The other side's number. */
  re: string;
  attempt: 1 | 2;
  a: readonly string[];
  pass: Pass | undefined;
  awaits: Awaits = 'nothing';
  over = false;
  answered: ((sdp: string) => void) | undefined;
  stopTimer: () => void = () => {};
  private readonly ends = new Set<() => void>();
  private readonly finish: (one: Run) => void;

  constructor(from: Hello | Offer, f: string, a: readonly string[], own: Own, finish: (one: Run) => void) {
    this.f = f;
    this.own = own;
    this.re = from.n;
    this.attempt = from.pass || own.logins ? 2 : 1;
    this.a = a;
    this.pass = own.logins?.[0] ?? from.pass;
    this.finish = finish;
  }
  done(): boolean {
    if (this.over) return false;
    this.finish(this);
    return true;
  }
  onEnd(run: () => void): void { if (this.over) run(); else this.ends.add(run); }
  end(): void {
    this.over = true;
    this.stopTimer();
    for (const run of this.ends) run();
  }
}

export class Tries {
  private readonly way: Way;
  private readonly spec: TriesSpec;
  private readonly runs = new Map<string, Run>();
  /** Of the next try of a pair or a guest; a host has one per guest. */
  private own: Own;
  /** The other side's numbers of tries that succeeded: a late hello of one of them begins nothing. */
  private readonly succeeded: string[] = [];
  private begun = 0;
  private begunFrom = 0;

  constructor(way: Way, spec: TriesSpec) {
    this.way = way;
    this.spec = spec;
    this.own = this.fresh();
    way.onEnd(() => { for (const one of [...this.runs.values()]) this.end(one); });
  }

  /** Says hello, unless a try runs already. A host never does: its guests come to it. */
  ring(): void {
    if (this.spec.role === 'host' || this.runs.size) return;
    if (Math.abs(this.way.now() - this.own.at) > SAME_FOR) this.own = this.fresh();
    this.hello(this.own);
  }

  /** Try 2 after `one` failed. `logins`: at the same PC, the first for this side, the second for the other. */
  second(one: Try, logins: readonly [Pass, Pass]): void {
    const own = this.fresh(logins);
    if (this.spec.role !== 'host') {
      for (const run of [...this.runs.values()]) this.end(run);
      this.own = own;
      this.hello(own);
      return;
    }
    const before = this.runs.get(one.f);
    if (before) this.end(before);
    // No number of the guest is known for this try; its offer brings one.
    const run = this.begin({ t: 'hello', n: '', relays: RELAYS }, one.f, own);
    if (run) this.invite(run);
  }

  /** Every message of the way; those of another kind are left to others. */
  read(message: Message): void {
    if (message.t === 'hello') this.onHello(message.f, message);
    if (message.t === 'offer' && message.to === this.way.f) void this.onOffer(message.f, message);
    if (message.t === 'answer' && message.to === this.way.f) this.onAnswer(message.f, message);
  }

  private offers(f: string): boolean {
    const { role } = this.spec;
    return role === 'offers' || role === 'guest' || (role === 'smaller' && this.way.f < f);
  }
  private fresh(logins?: readonly [Pass, Pass]): Own { return { n: hex(random(16)), at: this.way.now(), logins }; }
  private addresses(): string[] { return dialable(this.spec.addresses?.() ?? []); }
  private hello(own: Own, to?: string): void {
    const a = this.addresses();
    const pass = own.logins?.[1];
    void this.way.send({ t: 'hello', n: own.n, relays: RELAYS, ...(a.length ? { a } : {}), ...(pass ? { pass } : {}), ...(to ? { to } : {}) });
  }

  private onHello(f: string, hello: Hello): void {
    const { role } = this.spec;
    if (role === 'guest' ? hello.to !== this.way.f : role === 'host' && hello.to !== undefined) return;
    if (this.succeeded.includes(hello.n)) return;
    const running = this.runs.get(f);
    // Its offer may be on its way to the number it knows already: a login in its next hello takes nothing from that.
    const own = running?.awaits === 'offer' ? running.own : undefined;
    if (running) {
      if (!hello.pass || running.attempt === 2) return;
      this.end(running, !!own);
    }
    const run = this.begin(hello, f, own);
    if (!run) return;
    if (this.offers(f)) void this.offer(run); else this.invite(run);
  }
  /** Undefined: too many at once or in this minute; the other side knocks again. */
  private begin(from: Hello | Offer, f: string, own?: Own): Run | undefined {
    const host = this.spec.role === 'host';
    if (!this.mayBegin(host ? MOST_BEGUN_AS_HOST : MOST_BEGUN)) return undefined;
    if (!host) for (const run of [...this.runs.values()]) this.end(run, true);
    else if (this.runs.size >= MOST_GUESTS) {
      // The one that was invited first and has not come gives way.
      const idle = [...this.runs.values()].find((one) => one.awaits === 'offer');
      if (!idle) return undefined;
      this.end(idle);
    }
    const run = new Run(from, f, host ? [] : (from.a ?? []).filter(isElsewhere), own ?? (host ? this.fresh() : this.own), (one) => this.succeed(one));
    this.runs.set(f, run);
    this.arm(run);
    this.spec.began?.(run);
    return run;
  }
  private mayBegin(most: number): boolean {
    if (Math.abs(this.way.now() - this.begunFrom) >= MINUTE) { this.begunFrom = this.way.now(); this.begun = 0; }
    return this.begun < most && !!++this.begun;
  }
  /** The other side is to offer. */
  private invite(run: Run): void {
    run.awaits = 'offer';
    this.hello(run.own, this.spec.role === 'host' ? run.f : undefined);
  }

  private async offer(run: Run): Promise<void> {
    try {
      await this.spec.dial(run, async (sdp) => {
        const answer = new Promise<string>((resolve, reject) => {
          run.answered = resolve;
          run.onEnd(() => reject(new Error('the try is over')));
        });
        answer.catch(() => {});
        run.awaits = 'answer';
        const a = this.addresses();
        const pass = run.own.logins?.[1];
        await this.send(run, { t: 'offer', to: run.f, re: run.re, n: run.own.n, sdp: this.fit(run, sdp, 'offer'), ...(a.length ? { a } : {}), ...(pass ? { pass } : {}) });
        return answer;
      });
    } catch { this.fail(run); }
  }
  private onAnswer(f: string, answer: Answer): void {
    const run = this.runs.get(f);
    if (run?.awaits !== 'answer' || answer.re !== run.own.n) return;
    const sdp = checkSdp(answer.sdp, 'answer', run.attempt);
    if (sdp === undefined) return;
    run.awaits = 'nothing';
    this.arm(run);
    run.answered?.(sdp);
  }

  private async onOffer(f: string, offer: Offer): Promise<void> {
    if (this.offers(f)) return;
    let run = this.runs.get(f);
    // Without a try: it answers the hello of this side's own knock.
    const own = run?.own ?? (this.spec.role === 'host' ? undefined : this.own);
    if (!own || offer.re !== own.n || (run && run.awaits !== 'offer')) return;
    // From before its login: the one that goes with it follows. A host takes no login from a guest, so it waits for none.
    if (this.spec.role !== 'host' && run?.pass && !own.logins && !offer.pass) return;
    const sdp = checkSdp(offer.sdp, 'offer', offer.pass || own.logins ? 2 : run?.attempt ?? 1);
    if (sdp === undefined) return;
    run ??= this.begin(offer, f, own);
    if (!run) return;
    run.awaits = 'nothing';
    run.re = offer.n;
    if (offer.pass) { run.attempt = 2; run.pass = offer.pass; }
    this.arm(run);
    try {
      const mine = await this.spec.answer(run, sdp);
      await this.send(run, { t: 'answer', to: f, re: offer.n, sdp: this.fit(run, mine, 'answer') });
    } catch { this.fail(run); }
  }

  private fit(run: Run, sdp: string, op: 'offer' | 'answer'): string {
    const fit = fitSdp(sdp, op, run.attempt);
    if (fit === undefined) throw new Error(`no ${op} the other side would take`);
    return fit;
  }
  private async send(run: Run, body: Offer | Answer): Promise<void> {
    if (run.over || !(await this.way.send(body))) throw new Error('not sent');
    if (!run.over) this.arm(run);
  }
  /** The next step has this long from now. */
  private arm(run: Run): void {
    run.stopTimer();
    run.stopTimer = this.way.later(() => this.fail(run), STEP_FOR);
  }

  private succeed(run: Run): void {
    this.succeeded.push(run.re);
    if (this.succeeded.length > REMEMBERED) this.succeeded.shift();
    this.end(run);
  }
  private fail(run: Run): void {
    if (run.over) return;
    this.end(run);
    this.spec.failed?.(run);
  }
  /** `keep`: the number goes on into the try that takes this one's place, since the other side answers to it. */
  private end(run: Run, keep = false): void {
    if (this.runs.get(run.f) === run) this.runs.delete(run.f);
    if (!keep && this.own === run.own) this.own = this.fresh();
    run.end();
  }
}
