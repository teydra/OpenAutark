// The lifetime of one Moonwalk job and what the worker and the hands share.
// Owns: the current page view, history, sign-in and handover. Never: calling the worker or parsing commands.

import { costOf, isFinal, ruling } from './guard.ts';
import { loginView, rememberLinks } from './job-fresh.ts';
import { Looks } from './job-looks.ts';
import type { MoonNote } from './job-looks.ts';
import { nameOf, nameOnly, weigh } from './job-press.ts';
import type { Press, Read, Stand } from './job-press.ts';
import { FRESH_LOOK } from './job-result.ts';
import type { MoonEnd, MoonLeft, MoonResult } from './job-result.ts';
import type { Seen } from './job-shown.ts';
import { signingInStep } from './job-steps.ts';
import { asksLogin, readable, siteOf, sitesIn, wordsOf } from './job-text.ts';
import { loginsFor, passwordField, signInForm } from './logins.ts';
import type { LoginsOf } from './logins.ts';
import type { MoonAsk, MoonBill, MoonCommand, MoonLogins, MoonPage } from './types.ts';
import { bare, web } from './words.ts';
import type { MoonLine } from './words.ts';
import { quote } from '../../shared/model/moon-look.ts';
import type { MoonPermit } from '../../shared/model/moon-permit.ts';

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
  /** So many presses of a page are looked at while the model still thinks. */
  guesses?: number;
  /**
   * The one press that can't be taken back which the agent allows: this button, with this content, to this recipient. Every
   * other one is prepared and left to the agent. Money is never pressed either way.
   */
  send?: MoonPermit | null;
  /** What the worker is told about its screen and its commands; without it a web page (rules.ts). */
  rules?: string;
  /** The agent's stop: nothing is pressed after it, and the result comes at once. */
  signal?: AbortSignal;
  /** What happens, line by line, for a log: names and numbers, never a stored value. */
  log?: (entry: MoonNote & { t: number }) => void;
  /** What it is doing right now, in a few words for a person: names on the page, never what is written or stored. */
  onStep?: (step: string) => void;
  /** A press that can't be taken back and that the job orders goes after this pause, in which the person can stop it. Without it
   *  such a press is left to whoever gave the job. Money is left either way. False: they said something meanwhile, so look again before it. */
  review?: (text: string) => Promise<boolean>;
  /** The person's own job: what they add while it runs belongs to the job. */
  listen?: (take?: (text: string) => void, left?: readonly string[]) => void;
  /** The JOB may have been spoken and reach us in parts: the worker can wait for the rest of a sentence. Only with `listen`. */
  parts?: boolean;
}

/** The agent stopped the job. */
export class Stopped extends Error {}

export class JobState {
  job: string;
  readonly review: MoonJob['review'];
  /** What the person added since the model was asked last. */
  private readonly heard: string[] = [];
  private readonly listen: MoonJob['listen'];
  private wake: (() => void) | null = null;
  protected parts: boolean;
  readonly page: MoonPage;
  readonly ask: MoonAsk;
  readonly logins: MoonLogins | null;
  /** The allowed final press, until it is used: job-once.ts takes it before the press goes. */
  send: MoonPermit | null;
  /** The button whose permission is spent although its press did not go. */
  unpressed: string | null = null;
  protected readonly rules: string | undefined;
  protected readonly start: string | null;
  protected readonly words: string[];
  protected readonly limits: { calls: number; dollars: number; seconds: number };
  private readonly log: MoonJob['log'];
  private readonly onStep: MoonJob['onStep'];
  private lastStep = '';
  protected readonly t0 = performance.now();

  // ---- the end of the job, from outside or by itself ----
  protected readonly over = new AbortController();
  private readonly given: AbortSignal | undefined;
  private readonly halt: Promise<never>;
  private readonly stop = (): void => this.over.abort();

  // ---- what the job saw and did ----
  readonly bill: MoonBill[] = [];
  protected readonly messages: MoonResult['messages'] = [];
  readonly did: string[] = [];
  readonly left: MoonLeft[] = [];
  readonly seen: Seen[] = [];
  readonly at: Stand;
  readonly looks: Looks;
  end: MoonEnd | null = null;
  held = 0;
  /** What was held back once already. */
  readonly again = new Set<string>();
  /** Trouble the pages told and still show. */
  protected readonly woes = new Set<string>();

  // ---- logins ----
  private readonly loginsOf: LoginsOf;
  protected names: string[] = [];
  private readonly tried = new Set<string>();
  /** How often a password went into a site: twice at most, a third try may lock the account. */
  readonly put = new Map<string, number>();

  // ---- this answer of the model ----
  /** The page as the model decided on it. */
  protected lastFull: Read | null = null;
  failed: string[] = [];
  protected extra: string[] = [];
  acted = 0;
  wrote = false;
  /** The page may have changed since it was read. */
  dirty = false;
  lastOne: MoonLine | null = null;
  protected told = false;

  constructor({ job, url = null, page, ask, logins = null, files = {}, limits = {}, guesses = 2, send = null, rules, signal, log, onStep, review, listen, parts = false }: MoonJob) {
    this.job = job;
    this.parts = parts && !!listen;
    this.review = review;
    this.page = page;
    this.logins = logins;
    // On a phone a "no" can follow a touch that had its effect (a person's hand broke it off), and pressOnce (job-once.ts) reads a
    // "no" as "did not go". So no job there gets a press to give away.
    this.send = page.apps ? null : send;
    this.rules = rules;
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
    if (!this.start && this.host()) mine.add(this.host());
    this.at = { page, last: { head: '', lines: [], url: '', login: false }, fill: new Map(), typed: new Set(), links: new Map(), mine, lastPress: '' };
    this.looks = new Looks({ job, ask: this.ask, bill: this.bill, guesses, note: (x) => this.note(x) });
    this.loginsOf = { logins, named: mine, job, ask: this.ask, bill: this.bill, chosen: new Map() };
    this.listen = listen;
    listen?.((text) => {
      if (!text.trim()) return;
      this.heard.push(text.trim());
      this.wake?.();
    });
  }

  /** Words of the person nobody has worked on yet. */
  protected get waiting(): boolean { return this.heard.length > 0; }

  /** The job takes no more words: whoever started it gets those it did not work on, and all that still come (person-late.ts). */
  protected handBack(): void { this.listen?.(undefined, this.heard.splice(0)); }

  /** Waits for the person's next words, `ms` at most. Whether some came; a stop ends the wait like every other. */
  protected async more(ms: number): Promise<boolean> {
    if (this.waiting) return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await this.wait(new Promise<void>((done) => { this.wake = done; timer = setTimeout(done, Math.min(ms, this.rest())); }));
    } finally {
      clearTimeout(timer);
      this.wake = null;
    }
    return this.waiting;
  }

  /** Makes them part of the job, also for the second looks: what the person adds is as much their order as the first words. */
  protected takeHeard(): string {
    const words = this.heard.splice(0).join('\n');
    if (!words) return '';
    this.job = `${this.job}\n${words}`;
    this.looks.of.job = this.job;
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
    return Math.max(0, this.limits.seconds * 1000 - (performance.now() - this.t0));
  }

  /** Is the time of the job over? */
  late(): boolean {
    return this.rest() === 0;
  }

  /** The names of the logins for this site. They are looked up beside the first step already, so that they are there when a login page comes. */
  protected loginsHere(): Promise<string[]> {
    return loginsFor(this.host(), this.loginsOf);
  }

  async look(early = true): Promise<Read> {
    const { page, at } = this;
    this.alive();
    const read = await this.wait(page.look());
    at.last = { ...read, login: asksLogin(page) };
    void this.loginsHere();
    at.fill.clear();
    rememberLinks(at);
    this.seen.push({ url: read.url, text: bare(`${read.head} ${read.lines.join(' ')}`), head: read.head, lines: read.lines });
    at.typed.clear();
    if (early) this.looks.search(at);
    return at.last;
  }

  async settle(): Promise<boolean> {
    this.alive();
    return this.wait(this.page.settle());
  }

  /** Reads the page after what this answer did. The lines that are new since the model saw it. */
  async fresh(): Promise<string[]> {
    if (!this.acted) return [];
    const before = this.lastFull;
    await this.settle();
    await this.look();
    this.dirty = false;
    return this.at.last.lines.filter((l) => !before?.lines.includes(l));
  }

  // ---- signing in ----

  often(ref: string): void {
    const key = `${this.host()} ${ref}`;
    this.put.set(key, (this.put.get(key) ?? 0) + 1);
  }

  /**
   * A plain login page needs no model: one login fits, one name field, one password field, one button. One try per site, so
   * that no account gets locked.
   */
  protected async signIn(): Promise<void> {
    const { page, at, logins } = this;
    if (page.pending) return; // A new input would lose track of the unanswered write.
    const host = this.host();
    const pass = passwordField(page);
    if (pass === null || !logins || this.tried.has(host)) return;
    this.names = await this.wait(this.loginsHere());
    if (this.names.length !== 1) return;
    const [name] = this.names;
    const form = signInForm(page, at.last, pass);
    if (!form) return;
    const view = loginView(at, form.user, pass, form.go);
    if (!view) return;
    const [user, password] = await this.wait(Promise.all([logins.value(`@${name}.user`, host), logins.value(`@${name}.password`, host)]));
    if ('why' in user || 'why' in password) return;
    this.tried.add(host);
    this.step(signingInStep(host));
    const unchanged = async (): Promise<boolean> => {
      await this.look(false);
      return view === loginView(at, form.user, pass, form.go);
    };
    if (!await unchanged()) return;
    const press = weigh(at, { do: 'press', n: form.go });
    if (press) {
      const said = await this.wait(this.looks.at(press));
      if (ruling(press.floor, said) !== 'press' || isFinal(press.floor, said)) return; // then the model decides on the page itself
    }
    const before = at.last;
    const steps: MoonCommand[] = [
      { do: 'type', n: form.user, text: user.value },
      { do: 'secret', n: pass, text: password.value, host },
      { do: 'press', n: form.go },
    ];
    for (const step of steps) {
      // The form can change while the look runs and again on each input event.
      if (!await unchanged()) {
        this.failed.push('the sign-in page changed; look at the page again');
        return;
      }
      this.alive();
      const why = await page.do(step);
      if (why) {
        this.failed.push(`signing in by itself: ${why}`);
        return;
      }
      if (step.do === 'secret') this.often(`@${name}.password`);
    }
    await this.settle();
    const now = await this.look();
    if (now.login) {
      const says = now.lines.filter((l) => !before.lines.includes(l)).slice(0, 3).join(' / ') || 'nothing';
      this.failed.push(`the program tried to sign in with @${name}, the page says: ${says}`);
      return;
    }
    this.did.push(`signed in with @${name}`);
    this.note({ signedIn: name });
  }

  // ---- handing back: a press the agent makes itself ----

  /** Money stays with the agent: everything is prepared, only this press is left. */
  handOver(n: number, claim?: string): void {
    const { page, at } = this;
    const button = nameOnly(page, n);
    const cost = costOf(button, at.last.lines.map(readable));
    const says = `I left ${quote(nameOf(page, n))} unpressed. ${cost || 'The page does not say clearly what it costs'}. ${FRESH_LOOK} before acting.`;
    this.end = { end: 'ready', fixed: true, ref: n, button, cost, answer: says, claim,
      plain: `Everything is ready. Press ${quote(button)} yourself: ${cost || 'the page does not say clearly what it costs'}.` };
  }

  /** What can't be taken back stays with the agent too. `why`: the reason why the permission it gave for this press was not used. */
  async leave(c: MoonLine, press: Press, why = ''): Promise<void> {
    const n = /^(?:press|double)$/.test(c.do) ? c.n : undefined;
    const button = String(press.press.button);
    const question = this.page.ask ? ` of the question ${quote(this.page.dialog?.text)}` : '';
    const label = n === undefined ? `${quote(button)} (${String(press.press.kind)})` : `${quote(nameOf(this.page, n))}${question}`;
    await this.fresh();
    this.end = {
      end: 'ready', fixed: true, ...(n === undefined ? {} : { ref: n }), button,
      answer: `I left ${label} undone: ${why ? `your permission was not used (${why})` : 'it can\'t be taken back'}, so this step and any that follow are still yours. ${FRESH_LOOK} and check what is filled in before acting.${this.page.ask ? ' If the question is gone, check the outcome before considering another press.' : ''}`,
      plain: `Everything is ready up to ${label}. It can't be taken back, so I left it to you.`,
    };
  }

  async giveBack(c: MoonLine, press: Press, why: string): Promise<void> {
    const n = /^(?:press|double)$/.test(c.do) ? c.n : undefined;
    const label = n === undefined ? String(press.press.button) : this.page.what[n] ?? press.name;
    await this.fresh();
    const action = n === undefined ? 'do' : 'press';
    this.end = {
      end: 'stopped', fixed: true, ...(n === undefined ? {} : { ref: n }),
      answer: `I did not ${action} ${quote(label)}: ${why}. ${FRESH_LOOK} before acting.`,
      plain: `I did not ${action} ${quote(label)}: ${why}.`,
    };
  }

  /** The model hears why, and finds another way. */
  refuse(line: string, why: string): void {
    this.held += 1;
    this.note({ refused: line, why });
    this.failed.push(why);
  }
}
