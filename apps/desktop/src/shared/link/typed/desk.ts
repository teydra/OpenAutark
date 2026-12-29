// The desk of a device that others ask to be let in (29.12.2026): one per root it listens on, a number, a QR code or a join code.
// - Anybody can ask under a number, as often as he likes. So a few places, first come: nobody pushes another one out, and who finds
//   no place hears nothing, like everybody before the digits are typed.
// - Who was refused may be the person's own device. For five minutes after that no digits go to a request from the internet: else a
//   stranger who sits in the place gets them as his guess. One on the own network has a place of its own and still takes them.
// - The same `q` by both ways is one request. The same `q` with anything else changed is somebody else, and counts as refused.
// - With a QR or join code the secret is here already, so it goes on without anybody typing.
// Owns: places, which request digits go to, when one has gone. Never: a socket, a screen, what is given to whom, when it rings.

import type { Ask, DeviceKind, Want } from '../find/messages.ts';
import type { Bytes } from '../../bytes.ts';
import { ASK_GONE, REQUEST_FOR, TRIES, type Carrier, type Lane, type Tools } from './rules.ts';
import { Taker, type TakerEnd, type TakerSpec } from './taker.ts';

/** One request as a screen may show it. Before a right proof only pc or phone is known of it. */
/** `q` and `rk` together are one request: `q` alone can be taken by anybody who heard it. */
export interface Asked { q: string; rk: string; want: Want; kind: DeviceKind; lane: Lane; left: number; checking: boolean; proven: boolean }
/** `wrong`: they did not match, and it can be tried again. `over`: that was the last try. `crowded`: others were refused, nothing was tried. */
export type Entered = 'right' | 'wrong' | 'over' | 'crowded' | 'gone';

export interface DeskSpec extends Pick<TakerSpec, 'place' | 'began' | 'me' | 'lasts'> {
  /** What may be asked for under this root; the rest is dropped. */
  takes: readonly Want[];
  /** Places for each way. */
  places: number;
  /** The QR's or code's secret; undefined: a person types. */
  secret?: Bytes;
  /** Who this device is right now. */
  who(): Pick<TakerSpec, 'id' | 'chain'>;
  admit(asked: Asked, ...given: Parameters<TakerSpec['admit']>): ReturnType<TakerSpec['admit']>;
  back?: TakerSpec['back'];
  changed(): void;
  /** A new request has a place: it may ring. */
  came(asked: Asked): void;
  /** `gone`: it stopped asking before anybody proved anything. */
  over(asked: Asked, end: TakerEnd | { ok: false; why: 'gone' }): void;
}

/** How long a refusal counts, and how long an ended request is remembered. */
const CROWDED_FOR = 5 * 60_000;
const REMEMBER = 10 * 60_000;

interface Held { ask: Ask; lane: Lane; taker: Taker; checking: boolean; gone: () => void }

export class Desk {
  private readonly tools: Tools;
  private readonly carrier: Carrier;
  private readonly spec: DeskSpec;
  private held: Held[] = [];
  private readonly ended = new Set<string>();
  private uncrowd: (() => void) | undefined;
  private readonly timers = new Set<unknown>();
  private stopped = false;

  constructor(tools: Tools, carrier: Carrier, spec: DeskSpec) {
    this.tools = tools;
    this.carrier = carrier;
    this.spec = spec;
  }

  /** The one on the own network first: it is the nearer one, and nobody far away can sit there. */
  list(): Asked[] {
    return [...this.held].sort((a, b) => Number(b.lane === 'home') - Number(a.lane === 'home')).map(asked);
  }
  /** One from the internet found no place in the last five minutes. */
  get crowded(): boolean { return !!this.uncrowd; }

  hear(ask: Ask, lane: Lane): void {
    const { spec } = this;
    if (this.stopped || !spec.takes.includes(ask.want) || this.ended.has(ask.q)) return;
    const same = this.held.find((one) => one.ask.q === ask.q);
    if (same) {
      if (same.ask.rk !== ask.rk || same.ask.kind !== ask.kind || same.ask.want !== ask.want) { this.refuse(lane); return; }
      this.waitFor(same);
      if (lane === 'home' && same.lane === 'internet' && this.free('home')) { same.lane = 'home'; spec.changed(); }
      return;
    }
    if (!this.free(lane)) { this.refuse(lane); return; }
    const one = { ask, lane, checking: false, gone: () => {} } as unknown as Held;
    one.taker = new Taker(this.tools, this.carrier, {
      ask, place: spec.place, began: spec.began, me: spec.me, ...spec.who(), lasts: spec.lasts ?? REQUEST_FOR,
      admit: (...given) => spec.admit(asked(one), ...given),
      ...(spec.back ? { back: spec.back } : {}),
    });
    void one.taker.end.then((end) => this.leave(one, end));
    this.held.push(one);
    this.waitFor(one);
    spec.changed();
    spec.came(asked(one));
    if (spec.secret) void this.goOn(one, spec.secret);
  }

  /** The person typed the digits for this request. */
  async enter(q: string, secret: Bytes): Promise<Entered> {
    const one = this.held.find(({ ask }) => ask.q === q);
    if (!one || one.checking || one.taker.key) return 'gone';
    if (one.lane === 'internet' && this.crowded) return 'crowded';
    return this.attempt(one, secret);
  }

  /** The person says no. Before a right proof the other side hears nothing of it. */
  decline(q: string): void { this.held.find(({ ask }) => ask.q === q)?.taker.stop(); }

  stop(): void {
    this.stopped = true;
    for (const one of [...this.held]) one.taker.stop();
    for (const timer of this.timers) this.tools.timers.clear(timer as never);
    this.timers.clear();
    this.uncrowd = undefined;
  }

  // ----------------------------------------------------------------

  private async attempt(one: Held, secret: Bytes): Promise<Entered> {
    one.checking = true;
    one.gone();
    this.spec.changed();
    const right = await one.taker.take(secret);
    one.checking = false;
    if (right) { this.spec.changed(); return 'right'; }
    if (!this.held.includes(one) || !one.taker.left) return 'over';
    this.waitFor(one);
    this.spec.changed();
    return 'wrong';
  }
  private async goOn(one: Held, secret: Bytes): Promise<void> {
    for (let i = 0; i < TRIES; i++) if (await this.attempt(one, secret) !== 'wrong') return;
  }

  private free(lane: Lane): boolean { return this.held.filter((one) => one.lane === lane).length < this.spec.places; }

  private refuse(lane: Lane): void {
    if (lane === 'home') return;
    const before = this.uncrowd;
    before?.();
    this.uncrowd = this.later(() => { this.uncrowd = undefined; this.spec.changed(); }, CROWDED_FOR);
    if (!before) this.spec.changed();
  }

  /** It has gone when no `ask` comes any more. Not while digits are looked at: the asker is silent then because it found them right. */
  private waitFor(one: Held): void {
    one.gone();
    if (one.checking || one.taker.key) return;
    one.gone = this.later(() => { this.leave(one, { ok: false, why: 'gone' }); one.taker.stop(); }, ASK_GONE);
  }

  private leave(one: Held, end: TakerEnd | { ok: false; why: 'gone' }): void {
    if (!this.held.includes(one)) return;
    one.gone();
    this.held = this.held.filter((each) => each !== one);
    const { q } = one.ask;
    this.ended.add(q);
    if (!this.stopped) this.later(() => this.ended.delete(q), REMEMBER);
    this.spec.over(asked(one), end);
    this.spec.changed();
  }

  private later(run: () => void, ms: number): () => void {
    const timer = this.tools.timers.set(() => { this.timers.delete(timer); run(); }, ms);
    this.timers.add(timer);
    return () => { this.timers.delete(timer); this.tools.timers.clear(timer); };
  }
}

const asked = ({ ask, lane, taker, checking }: Held): Asked => ({ q: ask.q, rk: ask.rk, want: ask.want, kind: ask.kind, lane, left: taker.left, checking, proven: !!taker.key });
