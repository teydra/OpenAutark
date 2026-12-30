// The time both sides agree on (29.12.2026): topics change by the hour and a message is only read within two minutes, so a device
// whose clock is wrong would be alone. Relays of the list are asked for the `Date` of their web server. Two that agree are enough to
// say that all is well; to move the time by more than 30 seconds three of five others have to say the same, so a few relays that lie
// together move nothing. It is looked at again every hour, and five minutes after it was moved.
// Measured 29.12.2026: all 70 relays give the date, all within one second.
// Owns: the difference to the device's own clock. Never: sets that clock, topics, when a message is too old.

import type { World } from './line.ts';

const AT_ONCE = 3;
const ROUNDS = 3;
const TO_MOVE = 3;
const OF_OTHERS = 5;
const AGREE = 60;
const COUNTS_FROM = 30;
const ANSWER_IN = 5000;
const MINUTE = 60_000;
/** A refused date asks for a new look; more often than this a stranger could make us ask. Without a result yet, sooner. */
const LOOK_EVERY = 10 * MINUTE;
const UNTIL_KNOWN = 1 * MINUTE;
const AGAIN = 60 * MINUTE;
const AFTER_A_MOVE = 5 * MINUTE;

export class Clock {
  private readonly world: World;
  private readonly relays: readonly string[];
  private readonly moved: (away: boolean) => void;
  private away = 0;
  /** The difference of the last look, also a small one. */
  private exact = 0;
  private lookedAt = -Infinity;
  private again = UNTIL_KNOWN;
  private looking: Promise<void> | undefined;
  /** The first message need not wait any longer: the time is known, or nobody could say it soon. */
  settled = false;
  /** Relays agreed at least once. */
  known = false;

  /** `moved`: the difference changed (`away`), or it only settled. */
  constructor(world: World, relays: readonly string[], moved: (away: boolean) => void) { this.world = world; this.relays = relays; this.moved = moved; }

  /** Seconds since 1970, corrected. */
  seconds(): number { return this.here() + this.away; }
  /** The date for an event, to the second: a clock that is always 7 seconds late would mark its device on every topic. */
  date(): number { return this.here() + (Math.abs(this.exact - this.away) <= COUNTS_FROM ? this.exact : this.away); }
  /** Seconds the device's own clock is behind; 0: it is right, or nobody could say. */
  difference(): number { return this.away; }
  private here(): number { return Math.floor(this.world.now() / 1000); }

  /** It is time to look again. */
  due(): boolean { const since = this.world.now() - this.lookedAt; return since < 0 || since >= this.again; }
  /** Looks at the time again; `now`: also when the last look was a moment ago. */
  check(now = false): Promise<void> {
    const since = this.world.now() - this.lookedAt;
    if (!this.looking && !now && since >= 0 && since < (this.known ? LOOK_EVERY : UNTIL_KNOWN)) return Promise.resolve();
    return this.looking ??= this.look().finally(() => { this.looking = undefined; });
  }

  private async look(): Promise<void> {
    this.lookedAt = this.world.now();
    const left = this.world.date ? [...this.relays] : [];
    const found = await this.ask(left, AT_ONCE, 2);
    let away = this.away;
    if (found !== undefined) {
      if (Math.abs(found - away) > COUNTS_FROM) {
        const others = await this.ask(left, OF_OTHERS, TO_MOVE);
        if (others !== undefined && Math.abs(others - found) <= AGREE) away = Math.abs(others) > COUNTS_FROM ? others : 0;
      }
      this.known = true;
      this.exact = found;
    }
    this.again = away !== this.away ? AFTER_A_MOVE : this.known ? AGAIN : UNTIL_KNOWN;
    this.settle(away);
  }
  private settle(away: number): void {
    const other = away !== this.away;
    const news = other || !this.settled;
    this.away = away;
    this.settled = true;
    if (news) this.moved(other);
  }
  /** The difference that `need` relays agree on, and more than half of those that answered. Takes who it asks out of `left`. */
  private async ask(left: string[], atOnce: number, need: number): Promise<number | undefined> {
    const found: number[] = [];
    for (let round = 0; round < ROUNDS && left.length; round++) {
      const some = Array.from({ length: Math.min(atOnce, left.length) }, () => left.splice(Math.floor(Math.random() * left.length), 1)[0]!);
      const agreed = await new Promise<number | undefined>((resolve) => {
        let open = some.length;
        for (const host of some) void this.one(host).then((one) => {
          if (one !== undefined) found.push(one);
          const same = found.map((a) => found.filter((b) => Math.abs(a - b) <= AGREE)).find((list) => list.length >= need && list.length * 2 > found.length);
          if (same) resolve(Math.round(same.reduce((sum, value) => sum + value, 0) / same.length));
          else if (!--open) resolve(undefined);
        });
      });
      if (agreed !== undefined) return agreed;
      // Nobody could say it at once: messages go out by the device's own clock meanwhile.
      if (!this.settled) this.settle(this.away);
    }
    return undefined;
  }
  private one(host: string): Promise<number | undefined> {
    return new Promise((resolve) => {
      const timer = this.world.timers.set(() => resolve(undefined), ANSWER_IN);
      const done = (value?: number): void => { this.world.timers.clear(timer); resolve(value); };
      this.world.date!(host).then((date) => done(date === undefined || !Number.isFinite(date) ? undefined : date - this.here()), () => done());
    });
  }
}
