// Who finds the next press of a Moonwalk job when it is not simply the worker: a step prepared for a later page (`fits`), a quick
// press where one is sure (`quickly`), and a stronger model for the spot where the worker is stuck (`judge`).
// Owns: whether such a press goes, and when the worker counts as stuck. Never: what a line means (words.ts), or the order of a job (job.ts).

import { heldBack, thingFor } from './ahead.ts';
import { act, SCROLLED, WENT_BACK, WENT_HOME } from './job-action.ts';
import { handsOn, numberTexts } from './display.ts';
import { JobEnds } from './job-ends.ts';
import type { Read } from './job-page.ts';
import type { MoonEnd } from './job-result.ts';
import type { MoonMove } from './types.ts';
import { changes } from './words.ts';
import type { MoonLine } from './words.ts';

/** So long a prepared step waits for a page that has not changed yet, and how often it looks. */
const LATE_MS = 1_500;
const AGAIN_MS = 150;
/** So many quick presses in a row before the worker looks at where they led. */
const QUICK_MOST = 6;
const SCROLL_MOST = 3;
/** So many answers in a row without any progress mean the worker is stuck, and so many the stronger model gets for one spot. */
const STILL_MOST = 2;
const HELP_MOST = 3;

/** Nothing changed between two looks. */
const same = (old: Read, now: Read): boolean => old.head === now.head && changes(old, now) === null;

export class JobNext extends JobEnds {
  /** What quick presses did since the worker was asked last. */
  protected meanwhile: string[] = [];

  // ---- stuck (`judge`) ----
  /** The stronger model works this spot: why, and how often it was asked. */
  protected help: { why: string; asked: number } | null = null;
  /** There is no stronger model, or it can't answer now: the worker goes on alone. */
  protected helpless = false;
  /** Answers in a row that changed nothing, and what failed so far. */
  protected still = 0;
  protected readonly fell = new Set<string>();
  /** The end the worker gave when it wanted to stop. The stronger model looks first, once in a job. */
  protected gaveUp: MoonEnd | null = null;
  protected handed = false;

  /**
   * A prepared step gets the number of the one thing it means here. `old`: the page as it stood before the last press; while it
   * still stands there unchanged, the new one is only late. A page that did change and lacks the thing is another one than
   * expected: the step is dropped at once, and the worker looks.
   */
  protected async fits(c: MoonLine, line: string, old: Read | null): Promise<boolean> {
    const { page, at } = this;
    const until = performance.now() + Math.min(LATE_MS, this.rest());
    const late = (): boolean => old !== null && same(old, at.last);
    while (late() && !page.ask && performance.now() < until) {
      await this.wait(new Promise((done) => { setTimeout(done, AGAIN_MS); }));
      await this.settle();
      await this.look();
    }
    const found = late() ? { why: 'the page did not change' } : thingFor(page, c);
    const why = 'why' in found ? found.why : heldBack(page, c, found.n, this.written);
    if (why !== null || !('n' in found)) {
      this.drop(line, why ?? '');
      return false;
    }
    c.n = found.n;
    this.blind = true;
    return true;
  }

  /** What a display was asked about already: it can't be read, and one look has to be enough. */
  private readonly looked = new Set<string>();

  /** Why a Call, Send or Next beside a pad does not go: its display shows another number than the one typed. Null: it goes. */
  protected offDisplay(n: number | undefined): string | null {
    const { page, at } = this;
    this.going = null;
    if (n === undefined || !handsOn(page, n)) return null;
    const button = page.names[n] ?? '';
    this.onPad();
    const may = this.typed.verdict(numberTexts(page, at.last.lines), button, this.job);
    if ('no' in may) return `"${button}" was not pressed: ${may.no}`;
    if ('look' in may && !this.looked.has(may.look)) {
      this.looked.add(may.look);
      return `"${button}" was not pressed: ${may.look}. Look at the screen; if the right number stands there, press again`;
    }
    this.going = { button, shown: may.shown ?? null };
    return null;
  }

  protected drop(line: string, why: string): void {
    this.dropped = true;
    this.extra.push(`NOT RUN, nor anything after it: ${line.slice(0, 120)} (${why}). All before it went. Go on from this page.`);
    this.note({ line, why });
  }

  /**
   * The one place for a press that is found faster than the worker finds it: after the steps the worker prepared, before it is
   * asked. It is asked again on every new screen until it is not sure. What it did, the worker reads as PRESSED MEANWHILE.
   * Words the person adds are its next order: it is asked with them at once, and what it found for the older ones does not go.
   * Nothing of it goes while something failed, the page asks, or a sign-in stands open; and what could pay, send, delete or agree
   * goes to the worker (ahead.ts `heldBack`), as does the answer to the worker's own question.
   */
  protected async quickly(): Promise<void> {
    const { page, at, quick } = this;
    if (!quick) return;
    const busy = (): boolean => !!this.failed.length || !!this.extra.length || !!this.help || page.ask || page.pending || at.last.login || this.late();
    for (let k = 0; k < QUICK_MOST && !busy(); k++) {
      if (this.waiting) {
        this.takeHeard();
        k = 0;
      }
      if (this.forWorker) return;
      const found = await this.wait(quick({ job: this.job, look: at.last, page, did: this.did, last: this.last, signal: this.over.signal })).catch((error: unknown) => {
        this.alive();
        this.note({ quickly: String(error) });
        return null;
      });
      if (busy()) return;
      if (this.waiting) continue;
      const step = found && (found.move ? this.moveOf(found.move) : this.pressOf(found.n));
      if (!found || !step) return;
      if (typeof step === 'string') {
        this.note({ quickly: step, ...found });
        return;
      }
      const before = at.last;
      const from = this.did.length;
      this.acted = 0;
      this.by = { model: found.model, quick: true, asked: found.asked, sure: found.sure };
      await act(this, step, String(found.n ?? found.move));
      if (this.failed.length) return;
      this.meanwhile.push(...this.did.slice(from));
      await this.settle();
      await this.look();
      await this.signIn();
      if (same(before, at.last)) return;
    }
  }

  /** The press on a thing, null when it is not here or the worker looks at it, or why it is the worker's. */
  private pressOf(n: number | undefined): MoonLine | string | null {
    if (n === undefined || !this.page.order.includes(n)) return null;
    const press: MoonLine = { do: 'press', n };
    return heldBack(this.page, press, n, this.written, true) ?? (this.offDisplay(n) === null ? press : null);
  }

  /** Back, home or scrolling. Back and home go once for an order, a second one is the worker's to judge; what was written for this order may be lost by them. */
  private moveOf(move: MoonMove): MoonLine | string {
    const done = this.did.slice(this.last?.did ?? 0);
    if (move === 'down' || move === 'up') {
      return done.filter((one) => one.startsWith(SCROLLED)).length < SCROLL_MOST ? { do: 'scroll', ...(move === 'up' ? { up: true } : {}) } : 'scrolled enough';
    }
    if (done.includes(WENT_BACK) || done.includes(WENT_HOME)) return 'left already';
    return done.some((one) => one.startsWith('wrote ') || one.startsWith('added ')) ? 'something is written here' : { do: move };
  }

  /**
   * After an answer: is the worker stuck, or is it out again? Stuck is what the code can see: two answers in a row that changed
   * nothing, or the same thing not done a second time; or the worker says itself that it can't (`line`, stop). Then the
   * stronger model gets the same conversation until the page moved on, and the worker has it back.
   */
  protected judge(before: Read, excused: boolean): void {
    const moved = !same(before, this.at.last);
    // "Read first what lies behind it" is no failure: the step before it went.
    const falls = this.failed.filter((why) => !/^= : .*read first what/.test(why)).map((why) => /(?<!\d)\d{3,4}(?!\d)/.exec(why)?.[0] ?? why.slice(0, 40));
    const again = falls.some((one) => this.fell.has(one));
    for (const one of falls) this.fell.add(one);
    if (this.help) {
      if (!this.help.asked || (!(moved && !falls.length) && this.help.asked < HELP_MOST)) return;
      this.help = null;
      this.still = 0;
      this.fell.clear();
      return;
    }
    this.still = moved || excused ? 0 : this.still + 1;
    if (this.helpless || !(falls.length || this.still)) return;
    if (again || this.still >= STILL_MOST) this.help = { why: again ? 'the same thing was not done again' : 'its last answers changed nothing on this screen', asked: 0 };
    this.onTrouble?.();
  }
}
