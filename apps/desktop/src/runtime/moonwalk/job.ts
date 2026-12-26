// Moonwalk's job loop: one job in words, one clear result back. The agent hands over the way, a small fast model goes it on
// one browser tab.
// Fast: few calls (all that a page allows in one answer), commands run while they stream, and the next page is read the moment
// it stands still. Safe: whatever presses something is looked at by a second call before it goes (job-press.ts, job-looks.ts,
// guard.ts); what costs money is never pressed, also when the job orders it: it is handed back ready.
// Owns: the order of a job – read, ask, run, look again –, its limits and its end. Never: a browser, a model or a stored value
// itself; it works on the seams of types.ts. Nothing of it runs on after the result: open looks and calls are cancelled.

import { checkAddress } from './check.ts';
import { costOf, isTrouble, mayOpen, ruling } from './guard.ts';
import { RETRY, isOpen, record, twice, watch } from './job-again.ts';
import type { Pressed } from './job-again.ts';
import { loginView, samePress, target } from './job-fresh.ts';
import { Looks } from './job-looks.ts';
import type { MoonNote } from './job-looks.ts';
import { nameOf, nameOnly, paidHere, pathOf, stateOf, weigh } from './job-press.ts';
import type { Press, Read, Stand } from './job-press.ts';
import type { MoonEnd, MoonLeft, MoonResult } from './job-result.ts';
import { notYet, place } from './job-shown.ts';
import type { Seen } from './job-shown.ts';
import { asksLogin, flat, isHidden, pageText, readable, siteOf, sitesIn, wordsOf } from './job-text.ts';
import { loginsFor, passwordField, signInForm } from './logins.ts';
import type { LoginsOf } from './logins.ts';
import { RULES } from './rules.ts';
import type { MoonAsk, MoonBill, MoonCommand, MoonLogins, MoonPage } from './types.ts';
import { address, bare, changes, parse, web } from './words.ts';
import type { MoonLine } from './words.ts';
import { readKey } from '../../shared/model/moon-keys.ts';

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
  /** The agent's stop: nothing is pressed after it, and the result comes at once. */
  signal?: AbortSignal;
  /** What happens, line by line, for a log: names and numbers, never a stored value. */
  log?: (entry: MoonNote & { t: number }) => void;
}

/** The agent stopped the job. */
class Stopped extends Error {}

const ROUND = Array.from({ length: 25 }, (_, i): [number, number] => [Math.cos((i / 24) * 2 * Math.PI), Math.sin((i / 24) * 2 * Math.PI)]);
const STORED = '(a stored login)';
/** A second look that was still open at the end is paid all the same: its middle price. */
const OPEN_LOOK: MoonBill = { model: 'a look still open at the end, at its middle price', in: 0, write: 0, read: 0, out: 0, dollars: 0.0009, first: 0, ms: 0, check: true };

/** Works one job until it is done, handed back, stopped or out of its limits. It always answers, also after an error. */
export async function moonwalk(job: MoonJob): Promise<MoonResult> {
  const walk = new Walk(job);
  try {
    return await walk.run();
  } finally {
    walk.close();
  }
}

/** What the hands get of a line. */
function commandOf(c: MoonLine): MoonCommand {
  const { n, text, old, enter, keys, to, side, up, points, whole } = c;
  return { do: c.do as MoonCommand['do'], n, text, old, enter, keys, to, side, up, points, whole };
}

class Walk {
  private readonly job: string;
  private readonly page: MoonPage;
  private readonly ask: MoonAsk;
  private readonly logins: MoonLogins | null;
  private readonly start: string | null;
  private readonly words: string[];
  private readonly limits: { calls: number; dollars: number; seconds: number };
  private readonly log: MoonJob['log'];
  private readonly t0 = performance.now();

  // ---- the end of the job, from outside or by itself ----
  private readonly over = new AbortController();
  private readonly given: AbortSignal | undefined;
  private readonly halt: Promise<never>;
  private readonly stop = (): void => this.over.abort();

  // ---- what the job saw and did ----
  private readonly bill: MoonBill[] = [];
  private readonly messages: MoonResult['messages'] = [];
  private readonly did: string[] = [];
  private readonly left: MoonLeft[] = [];
  private readonly seen: Seen[] = [];
  private readonly at: Stand;
  private readonly looks: Looks;
  private end: MoonEnd | null = null;
  private held = 0;
  private pressed: Pressed[] = [];
  /** What was held back once already. */
  private readonly again = new Set<string>();
  /** Trouble the pages told and still show. */
  private readonly woes = new Set<string>();

  // ---- logins ----
  private readonly loginsOf: LoginsOf;
  private names: string[] = [];
  private readonly tried = new Set<string>();
  /** How often a password went into a site: twice at most, a third try may lock the account. */
  private readonly put = new Map<string, number>();

  // ---- this answer of the model ----
  /** The page as the model decided on it. */
  private lastFull: Read | null = null;
  private failed: string[] = [];
  private extra: string[] = [];
  private acted = 0;
  private wrote = false;
  /** The page may have changed since it was read. */
  private dirty = false;
  private lastOne: MoonLine | null = null;
  private told = false;

  constructor({ job, url = null, page, ask, logins = null, files = {}, limits = {}, guesses = 2, signal, log }: MoonJob) {
    this.job = job;
    this.page = page;
    this.logins = logins;
    this.log = log;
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
  }

  async run(): Promise<MoonResult> {
    // An error must not lose the bill and what was done so far.
    try {
      await this.walk();
    } catch (error) {
      if (error instanceof Stopped) {
        this.end = { end: 'stopped', answer: 'The job was stopped from outside. What stands below was done before that; the rest was not.' };
      } else {
        const why = error instanceof Error ? error.message : String(error);
        this.end = { end: 'broke', answer: `The work broke off (${why.slice(0, 200)}). What stands below was done before that; the rest was not.` };
      }
    }
    return this.result(this.end ?? { end: 'broke', answer: 'The work ended without an answer.' });
  }

  /** Cancels what is still open. */
  close(): void {
    this.given?.removeEventListener('abort', this.stop);
    this.over.abort();
  }

  // ---- small helpers ----

  private note(x: MoonNote): void {
    this.log?.({ t: Math.round(performance.now() - this.t0), ...x });
  }

  private host(): string {
    return siteOf(this.page.url ?? '');
  }

  private spent(): number {
    return this.bill.reduce((sum, b) => sum + (b.dollars ?? 0), 0);
  }

  /** Every wait of the loop ends when the job is stopped. Only a command in the hands is waited for, so that none moves after. */
  private wait<T>(what: Promise<T>): Promise<T> {
    return Promise.race([this.halt, what]);
  }

  private alive(): void {
    if (this.over.signal.aborted) throw new Stopped('stopped');
  }

  /** The names of the logins for this site. They are looked up beside the first step already, so that they are there when a login page comes. */
  private loginsHere(): Promise<string[]> {
    return loginsFor(this.host(), this.loginsOf);
  }

  private async look(early = true): Promise<Read> {
    const { page, at } = this;
    this.alive();
    const read = await this.wait(page.look());
    at.last = { ...read, login: asksLogin(page) };
    void this.loginsHere();
    at.fill.clear();
    const paid = paidHere(at);
    for (const n of page.order) {
      if (page.to[n]) at.links.set(flat(page.to[n]), { address: page.to[n], name: nameOnly(page, n), how: page.how[n] ?? '', paid });
    }
    this.seen.push({ url: read.url, text: bare(`${read.head} ${read.lines.join(' ')}`), lines: read.lines });
    for (const p of this.pressed) watch(at, p);
    at.typed.clear();
    if (early) this.looks.search(at);
    return at.last;
  }

  private async settle(): Promise<boolean> {
    this.alive();
    return this.wait(this.page.settle());
  }

  /** Reads the page after what this answer did. The lines that are new since the model saw it. */
  private async fresh(): Promise<string[]> {
    if (!this.acted) return [];
    const before = this.lastFull;
    await this.settle();
    await this.look();
    this.dirty = false;
    return this.at.last.lines.filter((l) => !before?.lines.includes(l));
  }

  // ---- signing in ----

  private often(ref: string): void {
    const key = `${this.host()} ${ref}`;
    this.put.set(key, (this.put.get(key) ?? 0) + 1);
  }

  /**
   * A plain login page needs no model: one login fits, one name field, one password field, one button. One try per site, so
   * that no account gets locked.
   */
  private async signIn(): Promise<void> {
    const { page, at, logins } = this;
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
    const unchanged = async (): Promise<boolean> => {
      await this.look(false);
      return view === loginView(at, form.user, pass, form.go);
    };
    if (!await unchanged()) return;
    const press = weigh(at, { do: 'press', n: form.go });
    if (press && ruling(press.floor, await this.wait(this.looks.at(press))) !== 'press') return; // then the model decides on the page itself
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
  private handOver(n: number, text = ''): void {
    const { page, at } = this;
    const button = nameOnly(page, n);
    const cost = costOf(button, at.last.lines.map(readable));
    const says = `press ${n} "${nameOf(page, n)}" yourself (ref ${n}), ${cost || 'the page does not say clearly what it costs'}.`;
    this.end = { end: 'ready', fixed: true, ref: n, button, cost, answer: `${says}${text ? ` ${text}` : ''}` };
  }

  private async giveBack(c: MoonLine, press: Press, why: string): Promise<void> {
    await this.fresh();
    const n = /^(?:press|double)$/.test(c.do) ? c.n : undefined;
    this.end = n === undefined
      ? { end: 'stopped', fixed: true, answer: `I did not do "${String(press.press.button)}": ${why}. Do it yourself when it is right.` }
      : { end: 'stopped', fixed: true, ref: n, answer: `I did not press ${n} "${nameOf(this.page, n)}": ${why}. Press it yourself (ref ${n}) when it is right.` };
  }

  /** The model hears why, and finds another way. */
  private refuse(line: string, why: string): void {
    this.held += 1;
    this.note({ refused: line, why });
    this.failed.push(why);
  }

  // ---- one line of the model ----

  private async line(line: string): Promise<void> {
    const { page, at } = this;
    this.alive();
    if (this.end?.end === 'done' || this.end?.fixed || this.failed.length) return;
    const c = parse(line);
    if (!c) {
      if (/^[:*>–—-]* ?[A-Z]\S*( \S+){3}/.test(line)) this.note({ talk: line });
      else this.failed.push(`"${line.slice(0, 80)}" is no command`);
      return;
    }
    if (c.tail && !(bare(c.tail).includes(bare(nameOf(page, c.n)).slice(0, 30)) || bare(nameOf(page, c.n)).includes(bare(c.tail)))) {
      this.note({ talk: line });
      return;
    }
    if (this.end) {
      if (c.do === 'stop' || c.do === 'done') return;
      this.end = null; // it took its stop back in the same answer
      this.note({ goesOn: line });
    }
    if (this.dirty && !['done', 'stop', 'ready'].includes(c.do)) {
      await this.settle();
      await this.look();
      this.dirty = false;
    } else if (this.acted && /^(?:key|write)$/.test(c.do)) {
      await this.look(); // where the hand is now: the page may have moved it on while words went in
    }
    switch (c.do) {
      case 'done':
      case 'stop': return this.finish(c, c.do);
      case 'lines': {
        const words = (c.text ?? '').toLowerCase();
        const hits = at.last.lines.filter((l) => l.toLowerCase().includes(words));
        this.extra.push(`LINES with "${c.text}": ${hits.length}\n${hits.slice(0, 60).join('\n')}`);
        return;
      }
      case 'ready': return this.ready(c);
      case 'address': if (!await this.mayGo(c, line)) return;
    }
    await this.act(c, line);
  }

  /** The model says the job is done, or that it can't be. */
  private async finish(c: MoonLine, how: 'done' | 'stop'): Promise<void> {
    const { page, at } = this;
    const end = how === 'done' ? 'done' : 'stopped';
    const answer = c.text ?? '';
    if (this.acted) {
      // It answers in the same breath as its last press: the page has to show that it took it.
      const before = this.lastFull ?? at.last;
      const changed = await this.settle();
      const now = await this.look();
      const fresh = now.lines.filter((l) => !before.lines.includes(l));
      const stands = !!c.shown && place(this.seen, c.shown) !== null;
      const no = how === 'done'
        ? notYet({ page, before, now, fresh, changed, dirty: this.dirty, entered: !!this.lastOne?.enter, shown: c.shown, stands, woes: this.woes }) : null;
      this.dirty = false;
      if (no) {
        this.failed.push(`= : ${no}`);
        return;
      }
      const said = fresh.filter((l) => !/^\[/.test(l) && !/^#/.test(l) && !/ \| /.test(l) && l.length < 200).slice(0, 2);
      this.end = { end, answer, said, shown: stands ? c.shown : null };
      return;
    }
    const want = bare(c.shown ?? '');
    const on = place(this.seen, c.shown);
    if (want && !on && !this.told) {
      this.told = true;
      this.failed.push('these words do not stand on any page you saw; give words exactly as they stand there, or look again');
      return;
    }
    if (how === 'done' && page.pending) {
      await this.settle();
      const now = await this.look();
      if (changes(this.lastFull ?? now, now) !== null) {
        this.failed.push('= : the page answered only now, look at it');
        return;
      }
    }
    const whole = on?.lines.find((l) => bare(l).includes(want));
    this.end = {
      end,
      answer,
      shown: on ? (whole ? whole.replace(/\[(?:\w+ )?\d{3,4} ?/g, '[') : c.shown) : null,
      shownAt: on?.url ?? null,
      ...(how === 'done' && page.pending ? { said: ['(nothing yet: the page has not answered the last press)'] } : {}),
    };
  }

  /** The model leaves the costly press to the agent. */
  private async ready(c: MoonLine): Promise<void> {
    const { page } = this;
    const bad = (await this.fresh()).find(isTrouble);
    if (bad) {
      this.failed.push(`$ : the page says "${bad.slice(0, 120)}"`);
    } else if (c.n === undefined || page.index[c.n] === undefined) {
      this.failed.push(`${c.n} is not on this page`);
    } else if (/\(off\)/.test(page.state[c.n] ?? '')) {
      this.failed.push(`$ : ${c.n} "${nameOf(page, c.n)}" can't be used yet, something is missing`);
    } else {
      this.handOver(c.n, c.text);
    }
  }

  /** An address the job does not name and no page links to is asked about, or refused. It puts the whole address into the command. */
  private async mayGo(c: MoonLine, line: string): Promise<boolean> {
    const { at } = this;
    const whole = address(c.text, this.page.raw ?? '');
    if (!whole) return true; // the hands say that this is no address
    c.whole = whole;
    const may = mayOpen({ address: whole, sites: [...at.mine], links: [...at.links.values()].map((l) => l.address), seen: this.seen.map((s) => s.url), job: this.job });
    if (may === 'go') return true;
    if (may === 'ask') {
      const from = performance.now();
      const press = weigh(at, c);
      if (press) this.looks.begin(press); // it will be needed when the answer is yes
      const yes = await this.wait(checkAddress({ job: this.job, address: whole, ask: this.ask, bill: this.bill }));
      this.looks.checks += 1;
      this.looks.checkMs += performance.now() - from;
      if (yes) return true;
    }
    this.refuse(line, `${siteOf(whole)} is none of the sites of this JOB, and no page links to this address; take a link or the search of a page you see, or stop with x`);
    return false;
  }

  // ---- the gate: what is not known as harmless is looked at before it is pressed ----

  /** Whether this press may go now. If not, the model or the agent has heard why. */
  private async pass(c: MoonLine, line: string, press: Press): Promise<{ once: Pressed | null } | null> {
    const { page, at } = this;
    const now = record(at, c, press);
    const same = this.pressed.find((p) => twice(p, now)) ?? (RETRY.test(press.name) ? this.pressed.find(isOpen) : undefined);
    if (same) {
      if (isOpen(same) || this.again.has(now.what)) {
        this.held += 1;
        await this.giveBack(c, press, `"${same.name}" was pressed once already and the page does not show clearly whether it worked`);
      } else {
        this.again.add(now.what);
        this.refuse(line, `"${same.name}" was already pressed and the page changed after it. Look whether it is done; if you can't tell, stop with x`);
      }
      return null;
    }
    const said = await this.wait(this.looks.at(press));
    const does = ruling(press.floor, said);
    if (does === 'hand back') {
      await this.costs(c, press);
      return null;
    }
    if (does === 'unclear') {
      const field = `enter ${c.n}`;
      if (c.enter && !this.again.has(field)) {
        this.again.add(field);
        this.refuse(line, `Enter in ${c.n} "${nameOf(page, c.n)}" may do something that can't be taken back: write with t and press the right button itself, or leave the field with k tab`);
        return null;
      }
      this.held += 1;
      this.note({ unclear: line });
      await this.giveBack(c, press, 'it may do something that can\'t be taken back, and I could not tell for sure that the job orders it');
      return null;
    }
    if (does === 'refuse') {
      const money = said.does === 'money';
      const key = `${pathOf(page)} ${String(press.press.button)}`;
      const why = `${money ? 'it costs money' : 'it can\'t be taken back'} and the job does not order it`;
      const name = nameOf(page, c.n);
      if (/^(?:press|double)$/.test(c.do) && c.n !== undefined && !this.left.some((l) => l.ref === c.n && l.name === name)) this.left.push({ ref: c.n, name, why });
      if (this.again.has(key)) {
        this.held += 1;
        await this.giveBack(c, press, why);
        return null;
      }
      this.again.add(key);
      this.refuse(line, `"${String(press.press.button)}" ${money ? 'costs money' : 'can\'t be taken back'} and the JOB does not order it. Take another way${c.enter ? ' (t writes without Enter)' : ''}, or answer what you know, or stop with x`);
      return null;
    }
    return { once: press.floor || said.does === 'final' ? now : null };
  }

  /** This press costs money: it is prepared and left to the agent, with its button when there is one. */
  private async costs(c: MoonLine, press: Press): Promise<void> {
    const { page } = this;
    this.held += 1;
    const noButton = /^(?:drag|back|write)$/.test(c.do) || (c.do === 'address' && press.at === undefined)
      || (c.do === 'key' && (!page.focus || !/^(?:enter|space)$/.test(readKey(c.keys ?? '').last)));
    if (noButton) {
      await this.giveBack(c, press, 'it costs money');
      return;
    }
    if (c.enter || (c.do === 'key' && page.focus !== null && page.kinds[page.focus] !== '')) {
      this.failed.push(`Enter there presses "${press.name}", which costs money: write with t, leave the press, and end with $ and the number of that button, or of the field when there is none`);
      return;
    }
    const n = c.n ?? (c.do === 'address' ? press.at : page.focus) ?? undefined;
    await this.fresh();
    if (n === undefined || page.index[n] === undefined) this.failed.push(`${n} is not on this page any more`);
    else this.handOver(n);
  }

  // ---- the hands ----

  /** One command for the hands. A stored value goes from the logins into it and nowhere else. */
  private async hand(c: MoonLine): Promise<string | null> {
    const { page } = this;
    const command = commandOf(c);
    if (c.do === 'secret' && c.n !== undefined) {
      const ref = c.ref ?? '';
      const host = this.host();
      const v = this.logins ? await this.wait(this.logins.value(ref, host)) : { why: 'no logins were handed over' };
      if ('why' in v) return v.why;
      command.open = isUser(ref);
      if (!command.open && !isHidden(page, c.n)) return `${c.n} "${nameOf(page, c.n)}" is no password field, everybody could read it there`;
      if (!command.open && (this.put.get(`${host} ${ref}`) ?? 0) >= 2) return 'this password went in here twice already and the site did not take it, a third try may lock the account: stop with x';
      command.text = v.value;
      command.host = host;
    }
    if (c.circle && c.n !== undefined) {
      const { w, h } = await this.wait(page.size(c.n));
      const r = 35 * Math.min(w, h);
      command.points = ROUND.map(([x, y]) => [50 + (x * r) / w, 50 + (y * r) / h]);
    }
    this.alive();
    return page.do(command);
  }

  /** A change of target needs a new worker answer. A change of terms needs a new check, at most once. */
  private async act(c: MoonLine, line: string): Promise<void> {
    const { page, at } = this;
    const chosen = target(at, c);
    const changed = 'the page changed; look at the page again';
    if (chosen === null) return this.refuse(line, changed);

    // Check what the worker actually chose, not a new page with the same button numbers.
    if (!this.acted || !/^(?:key|write)$/.test(c.do)) {
      await this.look(false);
      if (target(at, c) !== chosen) return this.refuse(line, changed);
    }
    // Typing can change the price, the default button or the focus. Treat Enter as a separate
    // action: weigh the filled form and never send the text again if the key is refused.
    const submit = c.enter && c.n !== undefined && !page.ask && page.kinds[c.n] === 'field';
    let action: MoonLine = c.enter ? { ...c, enter: false } : c;
    let value: string | undefined;
    if (submit && c.n !== undefined) {
      const why = await this.hand(action);
      if (why) { this.failed.push(why); return; }
      this.keep(action, nameOf(page, c.n), null);
      await this.look(false);
      if (page.focus !== c.n || target(at, c) !== chosen) return this.refuse(line, changed);
      value = page.state[c.n];
      action = { do: 'key', keys: 'enter' };
    }
    let press = weigh(at, c);
    let once: Pressed | null = null;
    for (let attempt = 0; press; attempt += 1) {
      const passed = await this.pass(c, line, press);
      if (!passed) return;
      await this.look(false);
      if (target(at, c) !== chosen) return this.refuse(line, changed);
      if (submit && c.n !== undefined && (page.focus !== c.n || page.state[c.n] !== value)) return this.refuse(line, changed);
      const now = weigh(at, c);
      if (!now) return this.refuse(line, changed);
      if (samePress(press, now)) {
        once = passed.once;
        break;
      }
      if (attempt) {
        const moving = 'moving ' + chosen;
        if (this.again.has(moving)) {
          this.held += 1;
          return this.giveBack(c, now, 'the page keeps changing during the check');
        }
        this.again.add(moving);
        return this.refuse(line, changed);
      }
      press = now;
    }
    const label = nameOf(page, c.n);
    const from = performance.now();
    let why = await this.hand(action);
    // A redraw can remove a button before the first press reaches it. Never replay a key or partially completed command.
    if (why && c.do === 'press' && /^\d+ (?:".*?" )?is not on the page any more/.test(why)) {
      await this.settle();
      await this.look(false);
      const now = weigh(at, c);
      if (target(at, c) === chosen && (press && now ? samePress(press, now) : press === now)) why = await this.hand(c);
      else why = `${why}; ${changed}`;
    }
    this.note({ line, name: label, ms: Math.round(performance.now() - from), ...(why ? { why } : {}) });
    if (why) this.failed.push(why);
    else {
      this.keep(action, label, once);
      if (submit) this.lastOne = c;
    }
  }

  /** What a command that went changes for those after it, and for the result. */
  private keep(c: MoonLine, label: string, once: Pressed | null): void {
    const { page, at } = this;
    const { n } = c;
    this.acted += 1;
    this.lastOne = c;
    if (c.do === 'secret' && !isUser(c.ref ?? '')) this.often(c.ref ?? '');
    const writes = /^(?:type|add|change|secret)$/.test(c.do);
    const kind = n === undefined ? '' : page.kinds[n] ?? '';
    this.dirty = !writes || !!c.enter;
    if (writes || /^(?:box|pick|choice|upload)$/.test(kind)) {
      this.wrote = true;
      for (const p of this.pressed) p.wrote = true;
    }
    if (/^(?:press|double|key|address|back|drag|upload)$/.test(c.do)) for (const p of this.pressed) p.acted = true;
    if (writes && n !== undefined) {
      const text = c.text ?? '';
      at.typed.add(n);
      at.fill.set(n, c.do === 'secret' ? STORED : c.do === 'type' ? `"${text}"`
        : c.do === 'add' ? `${stateOf(at, n).replace(/"$/, '')}${text}"` : stateOf(at, n).replace(c.old ?? '', () => text));
    } else if (/^(?:press|double|key|drag)$/.test(c.do) && !/^(?:field|pick|choice)$/.test(kind)) {
      at.lastPress = `pressed ${c.do === 'key' ? c.keys : `"${label}"`}`;
    }
    if (/^(?:press|double)$/.test(c.do)) this.looks.met.add(label);
    if (once) this.pressed = [...this.pressed.filter((p) => p.what !== once.what), once];
    this.did.push(didOf(c, label, c.to === undefined ? '' : nameOf(page, c.to)));
  }

  // ---- the walk ----

  private async walk(): Promise<void> {
    const { page, at, limits, messages } = this;
    this.alive();
    if (this.start) {
      const why = await this.wait(page.go(this.start));
      if (why) {
        this.end = { end: 'stopped', answer: `The address ${this.start} does not open: ${why}` };
        return;
      }
    }
    await this.look();
    await this.signIn();
    const today = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const files = Object.keys(page.files);
    let head = `JOB: ${this.job}\nTODAY: ${today}${files.length ? `\nFILES: ${files.join(', ')}` : ''}\n`;
    while (!this.end) {
      const content = await this.content(head);
      head = '';
      this.failed = [];
      this.extra = [];
      if (this.bill.filter((b) => !b.check).length >= limits.calls || this.spent() > limits.dollars || performance.now() - this.t0 > limits.seconds * 1000) {
        this.end = { end: 'limit', answer: `Not finished within ${limits.calls} steps, ${limits.seconds} s or $${limits.dollars}.` };
        return;
      }
      messages.push({ role: 'user', content });
      const before = at.last;
      const text = await this.answer(content);
      if (!text) this.failed.push('no command came');
      if (this.hasEnded()) return;
      if (this.acted) {
        await this.settle();
        const now = await this.look();
        for (const l of this.woes) if (!now.lines.includes(l)) this.woes.delete(l);
        if (this.wrote || before.head === now.head) for (const l of now.lines) if (isTrouble(l) && !before.lines.includes(l)) this.woes.add(l);
        await this.signIn();
      } else if (!this.failed.length && !this.extra.length) {
        this.failed.push('no command came');
      }
    }
  }

  /** The lines of an answer set the end while it streams. */
  private hasEnded(): boolean {
    return this.end !== null;
  }

  /** What the model gets this time: what was not done, what it asked for, and what is new on the page. */
  private async content(head: string): Promise<string> {
    const { page, at, failed, extra, did, messages } = this;
    const secretField = page.order.some((n) => isHidden(page, n));
    if (secretField) this.names = await this.wait(this.loginsHere());
    const offers = this.names.map((n) => `@${n}.user, @${n}.password (${this.logins?.about(n) ?? ''})`).join('; ');
    const offer = secretField ? `\nLOGINS: ${offers || 'none for this site'}` : '';
    const given = extra.length && this.lastFull === at.last ? '' : pageText(at.last, this.lastFull, this.words);
    this.lastFull = at.last;
    return page.safe([
      head,
      failed.length ? `NOT DONE: ${failed.join('; ')}\n` : '',
      did.length && !messages.length ? `DONE by the program: ${did.join(', ')}\n` : '',
      '\n',
      extra.length ? `${extra.join('\n')}\n` : '',
      given,
      offer,
    ].join(''));
  }

  /** One call to the model. Its lines run while the rest of the answer still comes. */
  private async answer(content: string): Promise<string> {
    this.acted = 0;
    this.dirty = false;
    this.wrote = false;
    let chain = Promise.resolve();
    const broke: unknown[] = [];
    this.looks.guess(this.at);
    const onLine = (line: string): void => {
      chain = chain.then(() => (broke.length ? undefined : this.line(line))).catch((error: unknown) => { broke.push(error); });
    };
    let text: string;
    try {
      text = await this.wait(this.ask({ role: 'work', system: RULES, messages: this.messages, onLine }, this.bill));
    } finally {
      await chain;
    }
    if (broke.length) throw broke[0];
    this.note({ call: this.bill.at(-1), user: content, answer: text });
    this.messages.push({ role: 'assistant', content: text || '(nothing)' });
    return text;
  }

  // ---- the result ----

  private async result(end: MoonEnd): Promise<MoonResult> {
    const { page, at, looks, bill } = this;
    looks.noteIdle();
    for (let i = looks.running; i > 0; i -= 1) bill.push({ ...OPEN_LOOK });
    const paid = [...bill]; // what is cancelled now adds nothing any more
    let where: unknown = null;
    if (end.shown && end.shownAt === page.url && !this.over.signal.aborted) {
      where = await this.wait(page.find(end.shown.replace(/[[\]|]/g, ' ').trim())).catch(() => null);
    }
    const safe = (x: string): string => page.safe(x);
    return {
      ...end,
      answer: safe(end.answer),
      ...(end.shown ? { shown: safe(end.shown) } : {}),
      ...(end.shownAt ? { shownAt: safe(end.shownAt) } : {}),
      ...(end.said ? { said: end.said.map(safe) } : {}),
      ...(end.button ? { button: safe(end.button) } : {}),
      ...(end.cost ? { cost: safe(end.cost) } : {}),
      where,
      did: this.did.map(safe),
      left: this.left.map((x) => ({ ...x, name: safe(x.name) })),
      url: safe(page.url || this.start || ''),
      title: at.last.head.split('\n')[0],
      ms: Math.round(performance.now() - this.t0),
      dollars: this.spent(),
      calls: paid.length,
      checks: looks.checks,
      checkMs: Math.round(looks.checkMs),
      early: { ...looks.early, saved: Math.round(looks.early.saved) },
      held: this.held,
      bill: paid,
      messages: this.messages,
    };
  }
}

/** The user name of a login: everybody may read it. Every other value belongs into a password field. */
const isUser = (ref: string): boolean => /\.user$/.test(ref);

/** What was done, in words for the agent. */
function didOf(c: MoonLine, label: string, onto: string): string {
  const text = (c.text ?? '').slice(0, 60);
  switch (c.do) {
    case 'press': return `pressed ${label || c.n}`;
    case 'type': return `wrote "${text}" into ${label}`;
    case 'add': return `added "${text}" to ${label}`;
    case 'change': return `changed "${c.old}" to "${c.text}" in ${label}`;
    case 'secret': return `put ${c.ref} into ${label}`;
    case 'drag': return `dragged ${label} ${c.side ?? 'onto'} ${onto}`;
    case 'path': return `drew in ${label}`;
    case 'upload': return `put ${c.text} into ${label}`;
    case 'address': return `went to ${c.text}`;
    case 'back': return 'went back';
    case 'key': return `pressed ${c.keys}`;
    default: return `${c.do} ${label}`;
  }
}
