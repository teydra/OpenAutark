// When a device says hello to another one it is not connected to (29.12.2026): four times at once, then rarely, for as long as it
// takes. A device that was offline knocks by itself when it comes back, so nobody has to ask often.
//   const knock = new Knock(way, () => tries.ring());
//   knock.start();   // the app started, a link dropped, a person opened something that needs it
//   knock.stop();    // the direct way stands
// Owns: the moments. Never: what is said, whether somebody answers.

import type { Way } from './way.ts';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** Seconds after the first hello: one that was lost or came too early is followed by another. */
const BURST = [4, 12, 30].map((one) => one * SECOND);
const LOOKING = 1 * MINUTE;
const RARELY = 30 * MINUTE;

export class Knock {
  private readonly way: Way;
  private readonly ring: () => void;
  private readonly waiting = new Set<() => void>();
  private on = false;
  private bursting = false;
  private looks = false;

  constructor(way: Way, ring: () => void) {
    this.way = way;
    this.ring = ring;
    // The own relays stand (again): what was said before could not be answered.
    way.onUp(() => { if (this.on) this.burst(); });
  }

  /** Knocks now, and goes on until `stop`. During the first 30 s of a knock another start changes nothing. */
  start(): void { this.on = true; if (!this.bursting) this.burst(); }
  /** A person is looking at something that needs the link: once a minute instead of twice an hour. */
  look(looks: boolean): void {
    if (looks === this.looks) return;
    this.looks = looks;
    if (this.on && !this.bursting) { if (looks) this.burst(); else this.next(); }
  }
  stop(): void { this.on = this.bursting = false; this.clear(); }

  private burst(): void {
    this.clear();
    this.bursting = true;
    BURST.forEach((after, at) => this.later(() => {
      if (at === BURST.length - 1) { this.bursting = false; this.next(); }
      this.ring();
    }, after));
    this.ring();
  }
  private next(): void {
    this.clear();
    // Not all devices of a company in the same second.
    this.later(() => { this.next(); this.ring(); }, (this.looks ? LOOKING : RARELY) * (0.9 + Math.random() * 0.2));
  }
  private later(run: () => void, ms: number): void {
    const cancel = this.way.later(() => { this.waiting.delete(cancel); run(); }, ms);
    this.waiting.add(cancel);
  }
  private clear(): void { for (const cancel of this.waiting) cancel(); this.waiting.clear(); }
}
