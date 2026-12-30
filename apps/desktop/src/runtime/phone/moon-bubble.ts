// The line a Moonwalk job shows in the phone's own bubble: who works there and the step it is at, for whoever holds the phone.
// Owns: that line's words and pace, and that no step stays there once the job is over. Never: holds the job up, or ends it because a
// line did not arrive – a phone without a bubble, or one whose person closed it, just gets no more of them.

import { realTimers, type Timers } from '../flow/timers.ts';
import type { PhoneDriver, PhoneStepOptions } from './driver.ts';

/** Nobody reads a step faster than this, and each line is a message to the phone. */
export const BUBBLE_EVERY_MS = 1000;

export class MoonBubble {
  private readonly send: ((line: string) => Promise<unknown>) | undefined;
  private readonly who: string;
  private readonly timers: Timers;
  private next: string | undefined;
  private busy = false;
  private told = false;
  private over = false;
  private wake: (() => void) | undefined;

  constructor(phone: Partial<Pick<PhoneDriver, 'say'>>, serial: string | undefined, step: PhoneStepOptions = {}, timers: Timers = realTimers) {
    this.who = step.by ?? 'Autark';
    this.timers = timers;
    if (phone.say) this.send = async (line) => phone.say!(serial, line, undefined, { ...step, screen: undefined });
  }

  /** The job's step now. While a line is on its way only the newest one waits. */
  tell(step: string): void {
    if (this.over || !this.send || !step) return;
    this.told = true;
    this.next = `${this.who}: ${step}`;
    if (!this.busy) void this.run();
  }

  /** The job is over: `last` is what came of it; without it the bubble says again what it says without a job. Empty: no more
   *  lines, the bubble itself leaves now. */
  end(last?: string): void {
    if (this.over) return;
    this.over = true;
    if (last === '') { this.next = undefined; this.wake?.(); return; }
    if (!this.send || !(this.told || last)) return;
    this.next = last ? `${this.who}: ${last}` : `${this.who} is using this phone`;
    if (this.busy) this.wake?.();
    else void this.run();
  }

  private async run(): Promise<void> {
    this.busy = true;
    while (this.next !== undefined) {
      const line = this.next;
      this.next = undefined;
      try {
        await this.send!(line);
      } catch {
        this.over = true;
        return;
      }
      if (!this.over) await this.pause();
    }
    this.busy = false;
  }

  /** Until the next line may go, or the job is over. */
  private pause(): Promise<void> {
    return new Promise((done) => {
      const timer = this.timers.set(done, BUBBLE_EVERY_MS);
      this.wake = () => { this.timers.clear(timer); done(); };
    });
  }
}
