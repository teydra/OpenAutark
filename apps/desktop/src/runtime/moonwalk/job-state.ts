// The lifetime of one Moonwalk job and what the worker and the hands share.
// Owns: the current page view, history, sign-in, the person's words and the question to them. Never: calling the worker or parsing commands.

import { nameOf } from './job-page.ts';
import type { MoonNote, Read, Stand } from './job-page.ts';
import { Typed } from './display.ts';
import type { Out } from './display.ts';
import type { MoonEnd, MoonResult } from './job-result.ts';
import type { Seen } from './job-shown.ts';
import { signingInStep } from './job-steps.ts';
import { asksLogin, isPageSecret, siteOf, sitesIn, wordsOf } from './job-text.ts';
import { LoginTries } from './login-tries.ts';
import { loginsFor, passwordField, signInForm } from './logins.ts';
import type { LoginsOf } from './logins.ts';
import type { MoonAsk, MoonBill, MoonCommand, MoonLogins, MoonNow, MoonPage, MoonQuestion, MoonQuick } from './types.ts';
import { bare, web } from './words.ts';
import type { MoonLine } from './words.ts';
import { CHANGED, whyNot } from '../../shared/model/moon-look.ts';

/** So often a sign-in looks again and repeats a step that was refused before it touched anything. */
const AGAIN = 2;

/** So long a question of the worker waits for the person. */
const ASK_MS = 5 * 60_000;

export interface MoonJob {
  /** What to do, in words: the way, what exactly is ordered, and what to bring back. */
  job: string;
  /** Where to begin; without it the job begins on the page the tab shows. */
  url?: string | null;
  page: MoonPage;
  ask: MoonAsk;
  logins?: MoonLogins | null;
  /** Files for an upload: name → path. The model sees the names. */
  files?: Record<string, string>;
  limits?: { calls?: number; dollars?: number; seconds?: number };
  /** What the worker is told about its screen and its commands; without it a web page (rules.ts). */
  rules?: string;
  /** The agent's stop: nothing is pressed after it, and the result comes at once. */
  signal?: AbortSignal;
  /** What happens, line by line, for a log: names and numbers, never a stored value. */
  log?: (entry: MoonNote & { t: number }) => void;
  /** What it is doing right now, in a few words for a person: names on the page, never what is written or stored. */
  onStep?: (step: string) => void;
  /** Shows the worker's question to the person; null: it is answered or over. The answer comes in through `listen`. Without it
   *  nobody sits in front of the job, and a question ends it as its result. */
  onAsk?: (text: string | null) => void;
  /** The person's own job: what they add while it runs belongs to the job. */
  listen?: (take?: (text: string) => void, left?: readonly string[]) => void;
  /** The JOB may have been spoken and reach us in parts: the worker can wait for the rest of a sentence. Only with `listen`. */
  parts?: boolean;
  /** Ordered in a live call, where no answer reaches the job: the worker chooses itself what the JOB leaves open. Never with `onAsk`. */
  alone?: boolean;
  /** Only a spoken job: resolves once the person speaks no more (still-speaking.ts). What nothing takes back waits for it. */
  silence?: () => Promise<void>;
  /** Finds a press faster than the worker, where it is sure (types.ts). Without it every press is the worker's. */
  quick?: MoonQuick;
  /** The worker met trouble: a stronger model may be asked soon, so whoever starts it can get it ready. */
  onTrouble?: () => void;
}

/** Words that end like a sentence. Three dots are half of one. */
const WHOLE = /[^.][.!?]\s*$/;
/** The agent stopped the job. */
export class Stopped extends Error {}

export class JobState {
  job: string;
  private readonly onAsk: MoonJob['onAsk'];
  /** What the person added since the model was asked last. */
  private readonly heard: string[] = [];
  /** What the person added and the worker has not read yet: a quick press may have been found for it already. */
  protected readonly unread: string[] = [];
  /** The order the job is at: the newest words, what was said before them and how many steps were done by then. Undefined: the job is one order. */
  protected last: MoonNow['last'];
  /** The next words belong to the order the job is at: they answer a question. */
  protected goesOn = false;
  /** The worker called the order finished: the next words are a new one, even when it took no step. */
  protected finished = false;
  /** Words only the worker can place: the answer to its own question. */
  protected forWorker = false;
  private readonly listen: MoonJob['listen'];
  private wake: (() => void) | null = null;
  protected parts: boolean;
  protected readonly alone: boolean;
  readonly page: MoonPage;
  readonly ask: MoonAsk;
  readonly logins: MoonLogins | null;
  protected readonly quick: MoonQuick | undefined;
  protected readonly silence: MoonJob['silence'];
  protected readonly onTrouble: MoonJob['onTrouble'];
  protected readonly rules: string | undefined;
  protected readonly start: string | null;
  protected readonly words: string[];
  protected readonly limits: { calls: number; dollars: number; seconds: number };
  private readonly log: MoonJob['log'];
  private readonly onStep: MoonJob['onStep'];
  private lastStep = '';
  protected readonly t0 = performance.now();
  /** Milliseconds the job waited for the person's answer: they don't count against its time. */
  private waited = 0;

  // ---- the end of the job, from outside or by itself ----
  protected readonly over = new AbortController();
  private readonly given: AbortSignal | undefined;
  private readonly halt: Promise<never>;
  private readonly stop = (): void => this.over.abort();

  // ---- what the job saw and did ----
  readonly bill: MoonBill[] = [];
  protected readonly messages: MoonQuestion['messages'] = [];
  readonly did: string[] = [];
  readonly seen: Seen[] = [];
  readonly at: Stand;
  end: MoonEnd | null = null;
  /** Trouble the pages told and still show. */
  protected readonly woes = new Set<string>();

  // ---- logins ----
  private readonly loginsOf: LoginsOf;
  protected names: string[] = [];
  private readonly tried = new Set<string>();
  /** An app the job names was just opened: the next one in front is it. */
  private expected = false;
  /** How often a password went into a site: twice at most, a third try may lock the account. */
  readonly tries = new LoginTries();

  // ---- this answer of the model ----
  /** Whose press it is, for the log. */
  by: { model: string; quick?: true; asked?: number; sure?: number } = { model: '' };
  /** The page as the model decided on it. */
  protected lastFull: Read | null = null;
  failed: string[] = [];
  protected extra: string[] = [];
  acted = 0;
  wrote = false;
  /** The fields this job wrote into: a button beside one of them may send it off (ahead.ts). */
  readonly written = new Set<number>();
  /** What went in on a pad, the press that hands it on now, and those that did (display.ts). */
  readonly typed = new Typed();
  going: Out | null = null;
  readonly out: Out[] = [];
  /** Steps prepared for a page not seen before went in this answer. */
  protected blind = false;
  /** A prepared step did not fit: nothing more of this answer goes, and the page was just read. */
  protected dropped = false;
  /** The page may have changed since it was read. */
  dirty = false;
  lastOne: MoonLine | null = null;
  protected told = false;

  constructor({ job, url = null, page, ask, logins = null, files = {}, limits = {}, rules, signal, log, onStep, onAsk, listen, parts = false, alone = false, silence, quick, onTrouble }: MoonJob) {
    this.job = job;
    this.parts = parts && !!listen;
    this.alone = alone && !onAsk;
    this.onAsk = onAsk;
    this.page = page;
    this.logins = logins;
    this.rules = rules;
    this.quick = quick;
    this.silence = silence;
    this.onTrouble = onTrouble;
    this.log = log;
    this.onStep = onStep;
    this.start = url ? web(url) : null;
    this.words = wordsOf(job);
    this.limits = { calls: limits.calls ?? 14, dollars: limits.dollars ?? 0.1, seconds: limits.seconds ?? 90 };
    page.files = files;

    const ends = this.over.signal;
    this.ask = (question, bill) => ask({ ...question, signal: question.signal ? AbortSignal.any([question.signal, ends]) : ends }, bill);
    this.halt = new Promise((_, stopped) => ends.addEventListener('abort', () => stopped(new Stopped('stopped')), { once: true }));
    this.halt.catch(() => {}); // when nobody waits just then
    this.given = signal;
    if (signal?.aborted) this.stop();
    else signal?.addEventListener('abort', this.stop, { once: true });

    const mine = new Set([siteOf(this.start ?? ''), ...sitesIn(job)].filter(Boolean));
    if (!this.start && this.place()) mine.add(this.place());
    this.at = { page, last: { head: '', lines: [], url: '', login: false }, mine };
    this.loginsOf = { logins, named: mine, job, ask: this.ask, bill: this.bill, chosen: new Map() };
    this.listen = listen;
    listen?.((text) => {
      if (!text.trim()) return;
      this.heard.push(text.trim());
      this.wake?.();
    });
  }

  /** Words of the person nobody has worked on yet. Nothing more of an answer goes until the worker has read them. */
  get waiting(): boolean { return this.heard.length > 0; }

  /** The job takes no more words: whoever started it gets those it did not work on, and all that still come (person-late.ts). */
  protected handBack(): void { this.listen?.(undefined, this.heard.splice(0)); }

  /** Waits for the person's next words, `ms` at most and no longer than `most`. Whether some came; a stop ends the wait like every other. */
  protected async more(ms: number, most = this.rest()): Promise<boolean> {
    if (this.waiting) return true;
    const from = performance.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await this.wait(new Promise<void>((done) => { this.wake = done; timer = setTimeout(done, Math.min(ms, most)); }));
    } finally {
      clearTimeout(timer);
      this.wake = null;
      this.note({ person: Math.round(performance.now() - from) });
    }
    return this.waiting;
  }

  /** Resolves when the person says something. Only one waits at a time: this, or `more`. */
  protected spoken(): Promise<void> {
    return new Promise((done) => {
      if (this.waiting) done();
      else this.wake = done;
    });
  }

  /** Asks the person and waits for their words, which come like all they say mid-job. False: nobody is there, or no answer came. */
  protected async question(text: string): Promise<boolean> {
    if (!this.onAsk) return false;
    const from = performance.now();
    this.onAsk(this.page.safe(text));
    try {
      return await this.more(ASK_MS, ASK_MS);
    } finally {
      this.waited += performance.now() - from;
      this.onAsk(null);
    }
  }

  /** Makes them part of the job: what the person adds is as much their order as the first words. Until something was done for an order, more words are the rest of it.
   *  So are words after half a sentence: "Tell Anna I'll be", her chat opened, then "back home." To a quick press that reads like an order to go home, so the worker takes it. */
  protected takeHeard(): string {
    const words = this.heard.splice(0).join('\n');
    if (!words) return '';
    const rest = !this.finished && this.did.length > (this.last?.did ?? 0) && !WHOLE.test(this.last?.words ?? this.job);
    if (rest) this.forWorker = true;
    const same = this.goesOn || rest || (!this.finished && this.did.length === (this.last?.did ?? 0));
    if (!same) this.last = { words, before: this.job, did: this.did.length };
    else if (this.last) this.last = { ...this.last, words: `${this.last.words}\n${words}` };
    this.goesOn = this.finished = false;
    this.unread.push(words);
    this.job = `${this.job}\n${words}`;
    this.loginsOf.job = this.job;
    for (const site of sitesIn(words)) this.at.mine.add(site);
    return words;
  }

  /** Cancels what is still open. */
  close(): void {
    this.given?.removeEventListener('abort', this.stop);
    this.over.abort();
  }

  // ---- small helpers ----

  note(x: MoonNote): void {
    this.log?.({ t: Math.round(performance.now() - this.t0), ...x });
  }

  /** Tells whoever watches what happens now. The job never waits for it, and a watcher that fails does not end the job. */
  step(what: string): void {
    const step = this.page.safe(what);
    if (!this.onStep || step === this.lastStep) return;
    this.lastStep = step;
    try {
      this.onStep(step);
    } catch (error) {
      this.note({ watcher: String(error) });
    }
  }

  host(): string {
    return siteOf(this.page.url ?? '');
  }

  /** Where a login would go: the site, and on a phone or a PC the app where none is shown. '' is no place for one. */
  place(): string {
    return this.page.apps ? this.page.site ?? '' : this.host();
  }

  protected spent(): number {
    return this.bill.reduce((sum, b) => sum + (b.dollars ?? 0), 0);
  }

  /** Every wait of the loop ends when the job is stopped. Only a command in the hands is waited for, so that none moves after. */
  wait<T>(what: Promise<T>): Promise<T> {
    return Promise.race([this.halt, what]);
  }

  alive(): void {
    if (this.over.signal.aborted) throw new Stopped('stopped');
  }

  /** How many milliseconds the job still has. */
  rest(): number {
    return Math.max(0, this.limits.seconds * 1000 - (performance.now() - this.t0 - this.waited));
  }

  /** Is the time of the job over? */
  late(): boolean {
    return this.rest() === 0;
  }

  /** The names of the logins for this site. They are looked up beside the first step already, so that they are there when a login page comes. */
  protected loginsHere(): Promise<string[]> {
    return loginsFor(this.place(), this.loginsOf);
  }

  /** On a phone or a PC: an app was opened by its name. Only one that the job itself names may get a login not noted for it. */
  opened(name: string): void {
    const plain = (text: string): string => ` ${text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
    const app = plain(name);
    this.expected = app.length > 4 && plain(this.job).includes(app);
  }

  async look(): Promise<Read> {
    const { page, at } = this;
    this.alive();
    const read = await this.wait(page.look());
    at.last = { ...read, login: asksLogin(page) };
    if (this.expected && /^(?:app|pc):/.test(this.place())) at.mine.add(this.place());
    this.expected = false;
    void this.loginsHere();
    this.seen.push({ url: read.url, text: bare(`${read.head} ${read.lines.join(' ')}`), head: read.head, lines: read.lines });
    return at.last;
  }

  async settle(): Promise<boolean> {
    this.alive();
    return this.wait(this.page.settle());
  }

  // ---- signing in ----

  /** Does a password this job put in stand in a field here? Until the next look, one just written still reads as empty. */
  loginStands(): boolean {
    const { page } = this;
    return this.tries.has(this.place()) && page.order.some((n) => isPageSecret(page, n) && (this.written.has(n) || (page.state[n] ?? '').startsWith('filled')));
  }

  /** Was this step refused before anything was pressed? Of a PC "gone" does not say so: its window may have closed on the press. */
  private untouched(why: string | null, { n = -1 }: MoonCommand): boolean {
    return why === CHANGED || (!this.page.pc && why === whyNot({ gone: true }, n, ''));
  }

  /**
   * A plain login page needs no model: one login fits, one name field, one password field, one button. One try per site, so
   * that no account gets locked.
   */
  protected async signIn(): Promise<void> {
    const { page, at, logins } = this;
    if (page.pending) return; // A new input would lose track of the unanswered write.
    const host = this.place();
    const pass = passwordField(page);
    if (pass === null || !logins || !host || this.tried.has(host)) return;
    this.names = await this.wait(this.loginsHere());
    if (this.names.length !== 1) return;
    const [name] = this.names;
    if (this.tries.fills(host, `@${name}.password`)) return; // the worker is at it already
    const form = signInForm(page, at.last, pass);
    if (!form) return;
    const go = nameOf(page, form.go);
    const [user, password] = await this.wait(Promise.all([logins.value(`@${name}.user`, host), logins.value(`@${name}.password`, host)]));
    if ('why' in user || 'why' in password) return;
    this.tried.add(host);
    this.step(signingInStep(host));
    const before = at.last;
    const steps: MoonCommand[] = [
      { do: 'secret', n: form.user, text: user.value, host, open: true },
      { do: 'secret', n: pass, text: password.value, host },
      { do: 'press', n: form.go },
    ];
    for (const [i, step] of steps.entries()) {
      let why: string | null = null;
      for (let tries = 0; !tries || (page.apps && tries <= AGAIN && this.untouched(why, step)); tries += 1) {
        this.alive();
        // A phone or a PC takes each step on a fresh look only, and its keyboard may have moved everything.
        if (page.apps && (i || tries)) {
          await this.settle();
          await this.look();
          if (this.place() !== host || !page.order.includes(step.n ?? -1) || (step.do === 'secret' && passwordField(page) !== pass)) {
            this.failed.push('signing in by itself: the screen changed, go on from here');
            return;
          }
        }
        why = await page.do(step);
      }
      if (why) {
        this.failed.push(`signing in by itself: ${why}`);
        return;
      }
      if (step.n === pass) this.tries.fill(host, `@${name}.password`);
      if (step.do === 'press') this.tries.send(host, go);
    }
    await this.settle();
    const now = await this.look();
    if (now.login || page.order.some((n) => isPageSecret(page, n))) {
      const says = now.lines.filter((l) => !before.lines.includes(l)).slice(0, 3).join(' / ') || 'nothing';
      this.failed.push(`the program tried to sign in with @${name}, the page says: ${says}`);
      return;
    }
    this.did.push(`signed in with @${name}`);
    this.note({ signedIn: name });
  }

}
