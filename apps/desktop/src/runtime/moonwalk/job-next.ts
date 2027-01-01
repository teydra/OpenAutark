// Who finds the next press of a Moonwalk job when it is not simply the worker: a step prepared for a later page (`fits`), a quick
// press where one is sure (`quickly`), and a stronger model for the spot where the worker is stuck (`judge`).
// Owns: whether such a press goes, and when the worker counts as stuck. Never: what a line means (words.ts), or the order of a job (job.ts).

import { heldBack, thingFor } from './ahead.ts';
import { act, didOf, SCROLLED, WENT_BACK, WENT_HOME } from './job-action.ts';
import { handsOn, numberTexts, takesBack } from './display.ts';
import { JobEnds } from './job-ends.ts';
import { isSilent } from './job-whole.ts';
import type { Read } from './job-page.ts';
import type { MoonEnd } from './job-result.ts';
import type { MoonFound, MoonMove } from './types.ts';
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
  /** An answer nobody hears any more still runs. The worker can be asked again once it is out. */
  protected running = false;
  /** How many answers a quick press overtook: they don't count as steps. `unheard`: the worker does not know it yet. */
  protected overtaken = 0;
  protected unheard = false;
  /** Quick presses since the worker was heard last. */
  protected inRow = 0;
  /** The screen and the order a quick press was looked for already. */
  private askedOn: { look: Read; job: string } | null = null;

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

  /** Before a step that nothing takes back, or whose name does not tell (a key too), the person has fallen silent. True: they said more. */
  protected async spokeOn(c: MoonLine): Promise<boolean> {
    const { page } = this;
    const lasts = c.enter || c.do === 'key'
      || (c.do === 'press' && c.n !== undefined && !takesBack(page, c.n) && heldBack(page, c, c.n, this.written, true) !== null);
    if (!this.silence || !lasts) return false;
    await this.wait(this.silence());
    return this.waiting;
  }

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

  /** The things of the page the worker was shown for this answer. */
  private shown: ReadonlySet<number> = new Set();

  /**
   * A number that follows words written in the same answer, while the page brought a button the worker never saw: in a chat Send
   * comes only once something is written, and Haiku pressed Attach in its place (2 of 10 messages, 30.12.2026). It looks again.
   * Where nothing new came, as on a login page, the answer goes on.
   */
  protected newButton(c: MoonLine, line: string): boolean {
    const { page, shown } = this;
    if (!page.apps || !this.wrote || c.do !== 'press' || c.n === undefined || c.ahead !== undefined || page.kinds[c.n] === 'field') return false;
    if (!/^(?:type|add|change|secret)$/.test(this.lastOne?.do ?? '')) return false;
    const come = page.order.find((n) => !shown.has(n) && page.kinds[n] !== 'field');
    if (come !== undefined) this.drop(line, `a new button came with the words: "${(page.names[come] ?? '').slice(0, 40)}"`);
    return come !== undefined;
  }

  /** The last step of the quick press, as the worker was just told it. */
  private quickDid: string | null = null;

  /** What quick presses did, for the worker's next question; and what it knows once it has read that and the page. */
  protected tellWorker(): string[] {
    this.shown = new Set(this.page.order);
    const told = this.meanwhile.splice(0);
    this.quickDid = told.at(-1) ?? null;
    return told;
  }

  /** The quick press went back, the worker read that and went back once more, out of the app; and it pressed "Dark" a second time
   *  (30.12.2026). Such a first step is asked about again; where the order takes the same step twice, it goes then. */
  protected doneAlready(c: MoonLine, line: string): boolean {
    const { quickDid } = this;
    this.quickDid = null;
    if (quickDid === null || this.acted || (c.do !== 'back' && c.do !== 'press')) return false;
    if (quickDid !== didOf(c, this.page.names[c.n ?? -1] ?? '', '')) return false;
    this.drop(line, 'the program did just this already, and this page is where it led. Do it again only if the JOB wants it twice');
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
   * A press that is found faster than the worker finds it, after the steps the worker prepared. Both are asked at the same moment
   * (job.ts `answer`), and only one of them presses on a screen: the quick one when it is sure before the worker's first line is
   * there, else the worker. What it did, the worker reads as PRESSED MEANWHILE. Words the person adds are its next order: what it
   * found for the older ones does not go. Nothing of it goes while something failed, the page asks, or a sign-in stands open; and
   * what could pay, send, delete or agree goes to the worker (ahead.ts `heldBack`), as does the answer to the worker's own question.
   *
   * Here it works alone, as long as an overtaken answer of the worker still runs. True: this screen is still to be asked about.
   */
  protected async quickly(): Promise<boolean> {
    if (!this.quick) return false;
    while (!this.quickRests()) {
      if (!this.running) return true;
      const found = await this.wait(this.findQuick());
      if (this.waiting) continue;
      const step = this.quickStep(found);
      if (!found || !step) return false;
      await this.goQuick(found, step);
    }
    return false;
  }

  /** Whether the next step is the worker's alone. */
  private quickRests(): boolean {
    const { page, at } = this;
    if (this.failed.length || this.extra.length || this.help || page.ask || page.pending || at.last.login || this.late()) return true;
    if (this.waiting) {
      this.takeHeard();
      this.inRow = 0;
    }
    return this.forWorker || this.inRow >= QUICK_MOST || (this.askedOn?.look === at.last && this.askedOn.job === this.job);
  }

  /** `beside`: the worker is asked too, so nobody waits for this answer. */
  protected findQuick(beside = false): Promise<MoonFound | null> {
    const { page, at, last } = this;
    this.askedOn = { look: at.last, job: this.job };
    return this.quick!({ job: this.job, look: at.last, page, did: this.did, last, signal: this.over.signal, ...(beside ? { beside } : {}) }).catch((error: unknown) => {
      if (!this.over.signal.aborted) this.note({ quickly: String(error) });
      return null;
    });
  }

  /** What was found as a step, null when it is the worker's. */
  protected quickStep(found: MoonFound | null): MoonLine | null {
    const step = found && (found.app ? { do: 'address', text: found.app } as MoonLine : found.move ? this.moveOf(found.move) : this.pressOf(found.n));
    if (typeof step !== 'string') return step;
    this.note({ quickly: step, ...found });
    return null;
  }

  protected async goQuick(found: MoonFound, step: MoonLine): Promise<void> {
    const { at } = this;
    const before = at.last;
    const from = this.did.length;
    this.acted = 0;
    this.inRow += 1;
    this.by = { model: found.model, quick: true, asked: found.asked, sure: found.sure };
    await act(this, step, String(found.n ?? found.move ?? found.app));
    if (this.failed.length) return;
    this.meanwhile.push(...this.did.slice(from));
    await this.settle();
    await this.look();
    await this.signIn();
    if (same(before, at.last)) this.askedOn = { look: at.last, job: this.job };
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
    // A page that shows nothing for a whole series is no spot to be stuck at; the worker hears it with the next content.
    if (!moved && !this.end && this.acted && !this.silent) {
      const why = this.unseen();
      if (why) this.failed.push(why);
    }
    // "Read first what lies behind it" is no failure: the step before it went.
    const falls = this.failed.filter((why) => !/^= : .*read first what/.test(why) && !isSilent(why)).map((why) => /(?<!\d)\d{3,4}(?!\d)/.exec(why)?.[0] ?? why.slice(0, 40));
    const again = falls.some((one) => this.fell.has(one));
    for (const one of falls) this.fell.add(one);
    if (this.help) {
      if (!this.help.asked || (!(moved && !falls.length) && this.help.asked < HELP_MOST)) return;
      this.help = null;
      this.still = 0;
      this.fell.clear();
      return;
    }
    this.still = moved || excused || this.failed.some(isSilent) ? 0 : this.still + 1;
    if (this.helpless || !(falls.length || this.still)) return;
    if (again || this.still >= STILL_MOST) this.help = { why: again ? 'the same thing was not done again' : 'its last answers changed nothing on this screen', asked: 0 };
    this.onTrouble?.();
  }
}
