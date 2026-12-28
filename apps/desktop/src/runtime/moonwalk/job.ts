// Moonwalk's job loop: one job in words, one clear result back. The agent hands over the way, a small fast model goes it on
// one browser tab.
// Fast: few calls (all that a page allows in one answer), commands run while they stream, and the next page is read the moment
// it stands still. Safe: whatever presses something is looked at by a second call before it goes (job-press.ts, job-looks.ts,
// guard.ts); what costs money is never pressed, also when the job orders it: it is handed back ready.
// Owns: the order of a job – read, ask, run, look again –, its limits and its end. Never: a browser, a model or a stored value
// itself; it works on the seams of types.ts. Nothing of it runs on after the result: open looks and calls are cancelled.

import { WorkforceError } from '../../shared/errors.ts';
import { bareName } from '../../shared/model/moon-permit.ts';
import { isTrouble } from './guard.ts';
import { nameOf } from './job-press.ts';
import { MoonRefused } from './job-refused.ts';
import type { MoonEnd, MoonResult } from './job-result.ts';
import { linesOf, notYet, place } from './job-shown.ts';
import { LISTENING_STEP, openingStep, PHONE_READING, readingStep } from './job-steps.ts';
import { isHidden, pageText } from './job-text.ts';
import { RULES } from './rules.ts';
import type { MoonBill } from './types.ts';
import { bare, changes, parse } from './words.ts';
import type { MoonLine } from './words.ts';
import { act } from './job-action.ts';
import { JobState, Stopped } from './job-state.ts';
import type { MoonJob } from './job-state.ts';

export type { MoonJob } from './job-state.ts';

/** A second look that was still open at the end is paid all the same: its middle price. */
const OPEN_LOOK: MoonBill = { model: 'a look still open at the end, at its middle price', in: 0, write: 0, read: 0, out: 0, dollars: 0.0009, first: 0, ms: 0, check: true };

/** So long the worker waits for the rest of a sentence before it goes by the words it has. */
export const REST_MS = 12_000;
const PARTS = 'THE JOB MAY BE SPOKEN and come in parts. Only when it breaks off in the middle, so that what to do or with what is still missing, do what is certain already and then send ... as your last line: the rest comes next. Never guess it. A JOB that can be done as it stands is complete.\n';

/** Works one job until it is done, handed back, stopped or out of its limits. It always answers, also after an error. */
export async function moonwalk(job: MoonJob): Promise<MoonResult> {
  const walk = new Walk(job);
  try {
    return await walk.run();
  } finally {
    walk.close();
  }
}

class Walk extends JobState {
  /** The worker waits for the rest of the JOB. */
  private open = false;

  async run(): Promise<MoonResult> {
    // An error must not lose the bill and what was done so far.
    try {
      await this.walk();
    } catch (error) {
      if (this.end?.end === 'pressed') {
        // The one press went out before the line broke or the job was stopped. That is what the agent has to know.
      } else if (error instanceof MoonRefused) {
        this.held += 1;
        this.end = { end: 'stopped', fixed: true, answer: error.message };
      } else if (error instanceof Stopped) {
        this.end = {
          end: 'stopped', plain: 'You stopped it.',
          answer: 'The job was stopped from outside. The step under way may have gone through; what stands below was done before it, nothing after it.',
        };
      } else {
        const why = error instanceof Error ? error.message : String(error);
        const unseated = error instanceof WorkforceError && error.details?.moonwalk === 'no_account';
        this.end = {
          end: 'broke', answer: `The work broke off (${why.slice(0, 200)}). The step under way may have gone through; what stands below was done before it, nothing after it.`,
          plain: unseated ? 'I had to stop here: no Claude account can go on right now, its limit may be reached.' : `Something went wrong: ${why.slice(0, 200)}`,
        };
      }
    }
    this.handBack();
    return this.result(this.end ?? { end: 'broke', answer: 'The work ended without an answer.' });
  }

  // ---- one line of the model ----

  private async line(line: string): Promise<void> {
    const { page, at } = this;
    this.alive();
    if (this.end || this.failed.length || this.open) return;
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
    if (c.do === 'more') {
      if (this.parts) this.open = true;
      else this.failed.push('... : no more words come, do the JOB as it stands or stop with x');
      return;
    }
    if (this.dirty && !['done', 'stop', 'ready'].includes(c.do)) {
      await this.settle();
      await this.look();
      this.dirty = false;
    } else if (this.acted && /^(?:key|write)$/.test(c.do)) {
      await this.look(); // where the hand is now: the page may have moved it on while words went in
    }
    // Another command would clear the tab's record of an unanswered write. Check before acting or declaring success.
    if (page.pending && c.do !== 'stop') {
      await this.settle();
      const now = await this.look();
      if (page.pending) {
        this.end = { end: 'stopped', answer: 'The page has not answered the last step. Its outcome is unknown. Check before trying again.' };
        return;
      }
      if (changes(this.lastFull ?? now, now) !== null) {
        this.failed.push('the page answered only now, look at it');
        return;
      }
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
    }
    await act(this, c, line);
  }

  /** The model says the job is done, or that it can't be. */
  private async finish(c: MoonLine, how: 'done' | 'stop'): Promise<void> {
    const { page, at } = this;
    // A worker can answer a question or describe a draft in any language. Its words cannot
    // verify a final action, even if they quote a delivery status that really is on the page.
    const end = how === 'stop' ? 'stopped' : 'answer';
    const says = how === 'stop' ? { answer: 'The worker ended the job here.', claim: c.text, plain: c.text } : { answer: c.text ?? '' };
    if (this.acted) {
      // It answers in the same breath as its last press: the page has to show that it took it.
      const before = this.lastFull ?? at.last;
      const changed = await this.settle();
      const now = await this.look();
      const fresh = now.lines.filter((l) => !before.lines.includes(l));
      const on = place(this.seen, c.shown);
      const no = how === 'done'
        ? notYet({ page, before, now, fresh, changed, dirty: this.dirty, entered: !!this.lastOne?.enter, shown: c.shown, stands: on !== null, woes: this.woes }) : null;
      this.dirty = false;
      if (no) {
        this.failed.push(`= : ${no}`);
        return;
      }
      const said = fresh.filter((l) => !/^\[/.test(l) && !/^#/.test(l) && !/ \| /.test(l) && l.length < 200).slice(0, 2);
      this.end = { end, ...says, said, shown: on && linesOf(on, c.shown ?? '') };
      return;
    }
    const want = bare(c.shown ?? '');
    const on = place(this.seen, c.shown);
    if (how === 'done' && want && !on && !this.told) {
      this.told = true;
      this.failed.push('these words do not stand on any page you saw; give words exactly as they stand there, or look again');
      return;
    }
    if (how === 'done' && want && !on) { // told once and still nowhere: it would only be the model's word
      this.end = {
        end: 'stopped', answer: 'The worker gave an answer, but no page I saw shows what it cites.', claim: c.text, shown: null,
        plain: `No page I saw shows this, so it is not confirmed: ${c.text ?? ''}`,
      };
      return;
    }
    this.end = {
      end,
      ...says,
      shown: on && linesOf(on, c.shown ?? ''),
      shownAt: on?.url ?? null,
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

  // ---- the walk ----

  private async walk(): Promise<void> {
    const { page, at, limits, messages } = this;
    this.alive();
    if (this.start) {
      this.step(openingStep(this.start));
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
    let head = `JOB: ${this.job}\nTODAY: ${today}${files.length ? `\nFILES: ${files.join(', ')}` : ''}\n${this.parts ? PARTS : ''}`;
    while (!this.end) {
      const content = await this.content(head);
      head = '';
      this.failed = [];
      this.extra = [];
      if (this.bill.filter((b) => !b.check).length >= limits.calls || this.spent() > limits.dollars || this.late()) {
        this.end = { end: 'limit', answer: `Not finished within ${limits.calls} steps, ${limits.seconds} s or $${limits.dollars}.`, plain: 'This took longer than one job may, so I stopped here. Tell me to go on, or do the rest yourself.' };
        return;
      }
      messages.push({ role: 'user', content });
      const before = at.last;
      const text = await this.answer(content);
      if (!text) this.failed.push('no command came');
      if (this.hasEnded()) {
        if (!this.waiting || !/^(?:answer|stopped|ready)$/.test(this.endKind())) return;
        this.end = null; // the person added something while the last answer came: that is still to be done
        continue;
      }
      const waited = this.open;
      if (waited) await this.restOfJob();
      if (this.acted) {
        await this.settle();
        const now = await this.look();
        for (const l of this.woes) if (!now.lines.includes(l)) this.woes.delete(l);
        if (this.wrote || before.head === now.head) for (const l of now.lines) if (isTrouble(l) && !before.lines.includes(l)) this.woes.add(l);
        await this.signIn();
      } else if (waited) {
        await this.look(); // the person may have moved something while they spoke
      } else if (!this.failed.length && !this.extra.length) {
        this.failed.push('no command came');
      }
    }
  }

  private async restOfJob(): Promise<void> {
    this.open = false;
    this.step(LISTENING_STEP);
    if (await this.more(REST_MS)) return;
    this.parts = false; // one wait in vain is enough
    this.failed.push('... : the person said no more, do the JOB as it stands or stop with x and say what is missing');
  }

  /** The lines of an answer set the end while it streams. */
  private endKind(): string { return this.end?.end ?? ''; }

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
    const added = this.takeHeard();
    return page.safe([
      head,
      added ? `THE PERSON ADDS TO THE JOB: ${added}\n` : '',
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
      chain = chain.then(() => (broke.length ? undefined : this.line(line))).catch((error: unknown) => {
        broke.push(error);
        if (error instanceof MoonRefused) this.over.abort(); // stop a worker still streaming commands
      });
    };
    this.step(this.page.apps ? PHONE_READING : readingStep(this.host()));
    let text: string;
    try {
      text = await this.wait(this.ask({ role: 'work', system: this.rules ?? RULES, messages: this.messages, onLine }, this.bill));
    } catch (error) {
      await chain;
      // Cancelling the worker must not hide the gate's reason for stopping it.
      throw broke[0] instanceof MoonRefused ? broke[0] : error;
    }
    await chain;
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
    // An end that leaves this button to the agent names it itself; one that came after it, such as a stop, does not.
    const unused = this.send?.button ?? (end.button && this.unpressed === bareName(end.button) ? null : this.unpressed);
    return {
      ...end,
      answer: safe(end.answer),
      ...(end.claim ? { claim: safe(end.claim) } : {}),
      ...(end.plain ? { plain: safe(end.plain) } : {}),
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
      ...(unused ? { unused: safe(unused) } : {}),
      bill: paid,
      messages: this.messages,
    };
  }
}
