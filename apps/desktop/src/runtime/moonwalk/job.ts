// Moonwalk's job loop: one job in words, one clear result back. The agent hands over the way, a small fast model goes it on
// one browser tab.
// Fast: one call per page, with all that a page allows in one answer; commands run while they stream, nothing else is asked before
// a press, and the next page is read the moment it stands still. The worker judges by itself what the job orders (rules.ts); where
// a step would go beyond it, it asks the person, and an agent's job ends with that question.
// Who finds the next press, in this order: the worker's own step prepared for this page, a quick press where one is sure
// (`quickly`), the worker, and where the worker is stuck a stronger model for that spot (`judge`); see job-next.ts.
// Owns: the order of a job – read, ask, run, look again – and its limits. Never: decides which end holds (job-ends.ts),
// or touches a browser, a model or a stored value itself; it works on the seams of types.ts. Nothing of it runs on after the
// result: open calls are cancelled.

import { WorkforceError } from '../../shared/errors.ts';
import { isFinal } from './ahead.ts';
import { isTrouble, nameOf } from './job-page.ts';
import type { Read } from './job-page.ts';
import { MoonRefused } from './job-refused.ts';
import { errorCode } from './job-story.ts';
import type { MoonResult } from './job-result.ts';
import { CHOOSING_STEP, HELP_STEP, LISTENING_STEP, openingStep } from './job-steps.ts';
import { isHidden, pageText } from './job-text.ts';
import { RULES } from './rules.ts';
import { changes, inGerman, meant, parse, quotedOnly, repeatsName } from './words.ts';
import type { MoonFound, MoonRole } from './types.ts';
import type { MoonLine } from './words.ts';
import { act } from './job-action.ts';
import { handsOn, numberTexts, takesBack } from './display.ts';
import { digitOn, keyFor, signsIn } from './pad.ts';
import { JobNext } from './job-next.ts';
import { Stopped } from './job-state.ts';
import type { MoonJob } from './job-state.ts';

export type { MoonJob } from './job-state.ts';

/** So long the worker waits for the rest of a sentence before it goes by the words it has. */
export const REST_MS = 12_000;
/** What does nothing new when a model that repeats itself writes it twice, and what may well be meant twice. */
const SAME_TWICE = /^(?:address|type|change|secret)$/;
const MAY_REPEAT = /^(?:scroll|lines|hover|ask|more|done|stop)$/;
/** What may follow a prepared step: more of them, and what presses and writes nothing. */
const AFTER_AHEAD = /^(?:scroll|back|home|lines|ask|more|done|stop)$/;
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

class Walk extends JobNext {
  /** The worker waits for the rest of the JOB. */
  private open = false;
  /** The worker's question to the person, until it is put to them. */
  private asked: string | null = null;
  /** The model that answers writes lines twice without meaning it, and the lines of this answer that went. */
  private repeats = false;
  private readonly went = new Set<string>();
  /** The person's words came with this question: when the worker then stops, that is their stop. */
  private fresh = false;
  /** An answer the person's words overtook: it runs out behind the next quick press. */
  private trailing: Promise<void> = Promise.resolve();

  async run(): Promise<MoonResult> {
    // An error must not lose the bill and what was done so far.
    try {
      await this.walk();
    } catch (error) {
      if (error instanceof MoonRefused) {
        this.end = { end: 'stopped', code: 'refused', fixed: true, answer: error.message };
      } else if (error instanceof Stopped) {
        this.end = {
          end: 'stopped', code: 'from_outside', plain: 'You stopped it.',
          answer: 'The job was stopped from outside. The step under way may have gone through; what stands below was done before it, nothing after it.',
        };
      } else {
        const why = error instanceof Error ? error.message : String(error);
        const unseated = error instanceof WorkforceError && error.details?.moonwalk === 'no_account';
        this.end = {
          end: 'broke', code: unseated ? 'no_account' : errorCode(error), answer: `The work broke off (${why.slice(0, 200)}). The step under way may have gone through; what stands below was done before it, nothing after it.`,
          plain: unseated ? 'I had to stop here: none of your connected AI accounts can go on right now. You can connect another one in Settings › Models.' : `Something went wrong: ${why.slice(0, 200)}`,
        };
      }
    }
    this.handBack();
    return this.result(this.end ?? { end: 'broke', code: 'no_answer', answer: 'The work ended without an answer.' });
  }

  // ---- one line of the model ----

  private async line(line: string): Promise<void> {
    const { page, at } = this;
    this.alive();
    if (this.end || this.failed.length || this.open || this.asked !== null || this.waiting || this.dropped) return;
    if (this.gaveUp && !this.help?.asked) return; // the worker stopped above: what it wrote after that never goes
    const c = parse(line);
    if (!c || (c.do === 'home' && (!page.apps || page.pc))) {
      if (meant(line)) this.failed.push(`"${line.slice(0, 80)}" is no command`);
      else this.note({ talk: line });
      return;
    }
    if (c.tail && !repeatsName(c.tail, nameOf(page, c.n))) {
      const words = quotedOnly(c.tail);
      if (words === null) {
        this.note({ talk: line });
        return;
      }
      // Its letter is missing. Passed over as talk, the Send right behind it would send an empty mail (seen with Haiku, 29.12.2026).
      if (page.kinds[c.n ?? 0] !== 'field') {
        this.failed.push(`"${line.slice(0, 80)}" is no command`);
        return;
      }
      Object.assign(c, { do: 'type', text: words, enter: false, tail: undefined });
    }
    if (this.blind && c.ahead === undefined && !AFTER_AHEAD.test(c.do)) {
      this.drop(line, 'look at this page first');
      return;
    }
    // Claude thinks aloud now and then and writes its press a second time: one order was saved twice (30.12.2026). It may well mean a "+" twice.
    const undo = c.do === 'press' && c.n !== undefined && takesBack(page, c.n); // one press per digit
    const final = c.do === 'press' && c.n !== undefined && !undo && isFinal(page, c.n) ? `final ${c.n}` : '';
    if ((this.repeats && !undo && !MAY_REPEAT.test(c.do) && this.went.has(line.trim())) || this.went.has(final)) {
      if (!SAME_TWICE.test(c.do)) this.failed.push(`"${line.slice(0, 80)}" stands twice in this answer and went once. If a second one is meant, send it again now, with all that follows`);
      return;
    }
    // One row number per digit is where the worker slips, and a Call or Send behind it would go out with the wrong number.
    const digit = c.do === 'press' && c.ahead === undefined ? digitOn(page, c.n) : null;
    if (digit !== null) {
      this.failed.push(`${c.n} is the key ${digit} of a pad: type there with n and the signs on the keys, all in one line, like n "${digit}". The program finds the keys`);
      return;
    }
    if (c.do === 'more') {
      if (this.parts) this.open = true;
      else this.failed.push('... : no more words come, do the JOB as it stands or stop with x');
      return;
    }
    if (c.do === 'ask') {
      // "Do you want me to send it now?" stood right behind the Send that went (30.12.2026). A yes to it could pay twice.
      if ([...this.went].some((one) => one.startsWith('final '))) {
        this.failed.push(`the question "${(c.text ?? '').slice(0, 80)}" was not asked: the press before it went out. See what the screen shows now, then ask only if it is still open`);
        return;
      }
      this.asked = c.text ?? '';
      return;
    }
    const old = this.dirty ? at.last : null;
    // After any step on a phone or PC the screen is a new one. The step brought it along, so this costs no way there.
    if ((this.dirty || (page.apps && this.acted > 0)) && !['done', 'stop'].includes(c.do)) {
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
        this.end = { end: 'stopped', code: 'silent', answer: 'The page has not answered the last step. Its outcome is unknown. Check before trying again.' };
        return;
      }
      if (changes(this.lastFull ?? now, now) !== null) {
        this.failed.push('the page answered only now, look at it');
        return;
      }
    }
    switch (c.do) {
      case 'done': return this.finish(c, 'done');
      case 'stop': {
        await this.finish(c, 'stop');
        if (this.help || this.handed || this.helpless || this.fresh) return;
        this.handed = true;
        this.gaveUp = this.end;
        this.end = null;
        this.help = { why: `it wanted to stop: ${c.text ?? ''}`, asked: 0 };
        return;
      }
      case 'lines': {
        const words = (c.text ?? '').toLowerCase();
        const hits = at.last.lines.filter((l) => l.toLowerCase().includes(words));
        this.extra.push(`LINES with "${c.text}": ${hits.length}\n${hits.slice(0, 60).join('\n')}`);
        return;
      }
    }
    if (c.ahead !== undefined && !(await this.fits(c, line, old))) return;
    // A web page is not looked at again after words went into a field; what stands there now decides whether a Send goes.
    if (c.do === 'press' && !page.apps && this.acted && c.n !== undefined && handsOn(page, c.n)) await this.look();
    const off = c.do === 'press' ? this.offDisplay(c.n) : null;
    if (off !== null) {
      this.failed.push(off);
      return;
    }
    this.went.add(line.trim());
    if (c.do === 'pad') return this.pad(c.text ?? '', line);
    if (final) this.went.add(final);
    await act(this, c, line);
    this.going = null;
  }

  /** Types on a pad, key by key. A sign without a key: nothing goes. A key that is gone on the way: the rest does not go. */
  private async pad(text: string, line: string): Promise<void> {
    const { page } = this;
    const signs = signsIn(text);
    const lost = signs.filter((sign) => !keyFor(page, sign));
    if (!signs.length || lost.length) {
      this.failed.push(signs.length ? `n: no key here for ${[...new Set(lost)].join(' ')}, so nothing was typed. Write only signs that stand on a key` : 'n: it names no key');
      return;
    }
    this.onPad();
    this.typed.start(numberTexts(page, this.at.last.lines));
    for (const [i, sign] of signs.entries()) {
      if (i) {
        await this.settle();
        await this.look();
      }
      const key = page.ask || this.waiting ? null : keyFor(page, sign);
      if (!key) {
        if (!this.waiting) this.failed.push(`n: only the first ${i} of ${signs.length} keys went, then the screen had no key ${sign}. See what stands there now`);
        return;
      }
      await act(this, { do: key.long ? 'right' : 'press', n: key.n }, line);
      if (this.failed.length) {
        this.failed.push(`n: ${i} of ${signs.length} keys went before that`);
        return;
      }
      this.typed.key(sign);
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
        this.end = { end: 'stopped', code: 'address', answer: `The address ${this.start} does not open: ${why}` };
        return;
      }
    }
    await this.look();
    await this.signIn();
    const today = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const files = Object.keys(page.files);
    let head = `JOB: ${this.job}\nTODAY: ${today}${inGerman(this.job) ? '\nTHE PERSON SPEAKS German: write what they hear, inside = and ?, in German' : ''}${files.length ? `\nFILES: ${files.join(', ')}` : ''}\n${this.parts ? PARTS : ''}`;
    while (!this.end) {
      let both = await this.quickly();
      while (this.running) { // words that come now are the quick press's again, and don't wait for an answer nobody hears
        await this.wait(Promise.race([this.trailing, this.spoken()]));
        if (!this.waiting) break;
        both = await this.quickly();
        if (this.waiting) break;
      }
      await this.wait(this.trailing);
      if (this.waiting) both = await this.quickly();
      const content = await this.content(head);
      head = '';
      this.failed = [];
      this.extra = [];
      const steps = this.bill.length - this.overtaken;
      if (steps >= limits.calls || this.spent() > limits.dollars || this.late()) {
        this.end = this.gaveUp ?? { end: 'limit', code: steps >= limits.calls ? 'steps' : this.late() ? 'time' : 'money', answer: `Not finished within ${limits.calls} steps, ${limits.seconds} s or $${limits.dollars}.`, plain: 'This took longer than one job may, so I stopped here. Tell me to go on, or do the rest yourself.' };
        return;
      }
      messages.push({ role: 'user', content });
      const before = at.last;
      const text = await this.answer(content, both ? this.findQuick(true) : null);
      if (text === null) continue; // the quick press went, and the page after it is read
      if (!text && !this.waiting) this.failed.push('no command came');
      if (this.hasEnded()) {
        if (!this.waiting || !/^(?:answer|stopped)$/.test(this.endKind())) return;
        this.end = null; // the person added something while the last answer came: that is still to be done
        continue;
      }
      const waited = this.open || this.asked !== null;
      if (this.open) await this.restOfJob();
      if (this.asked !== null) await this.askPerson(this.asked);
      if (this.hasEnded()) return;
      if (this.acted) {
        if (!this.dropped || this.dirty) {
          await this.settle();
          await this.look();
        }
        const now = at.last;
        for (const l of this.woes) if (!now.lines.includes(l)) this.woes.delete(l);
        if (this.wrote || before.head === now.head) for (const l of now.lines) if (isTrouble(l) && !before.lines.includes(l)) this.woes.add(l);
        await this.signIn();
      } else if (waited) {
        await this.look(); // the person may have moved something while they spoke
      } else if (!this.failed.length && !this.extra.length && !this.waiting && !this.gaveUp) {
        this.failed.push('no command came');
      }
      this.judge(before, waited || this.waiting || (this.extra.length > 0 && !this.dropped));
    }
  }

  private async restOfJob(): Promise<void> {
    this.open = false;
    this.step(LISTENING_STEP);
    if (await this.more(REST_MS)) {
      this.goesOn = this.did.length === (this.last?.did ?? 0); // once something was done for these words, what follows is the next order
      return;
    }
    this.parts = false; // one wait in vain is enough
    this.failed.push('... : the person said no more, do the JOB as it stands or stop with x and say what is missing');
  }

  /** The person's words come with the next content, right after the worker's own question. Without them the job ends here. */
  private async askPerson(question: string): Promise<void> {
    this.asked = null;
    this.goesOn = this.forWorker = await this.question(question);
    if (this.goesOn) return;
    this.end = {
      end: 'stopped', code: 'no_reply', answer: 'The worker needs an answer before it goes on; nothing after this was done.', claim: question,
      plain: `I still needed to know: ${question}`, question,
    };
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
    this.takeHeard();
    this.forWorker = false;
    const added = this.unread.splice(0).join('\n');
    this.fresh = !!added;
    const meanwhile = this.meanwhile.splice(0);
    const unheard = this.unheard;
    this.unheard = false;
    return page.safe([
      head,
      this.help && !this.help.asked ? `YOU TAKE OVER THIS SPOT from a quicker model that is stuck here (${this.help.why}). Find the way it did not see. Stop with x only when there is none.\n` : '',
      added ? `THE PERSON ADDS TO THE JOB: ${added}\n` : '',
      failed.length ? `NOT DONE: ${failed.join('; ')}\n` : '',
      did.length && !messages.length ? `DONE by the program: ${did.join(', ')}\n` : '',
      unheard ? 'NOTHING OF YOUR LAST ANSWER RAN: the program was faster.\n' : '',
      meanwhile.length && messages.length ? `PRESSED MEANWHILE by the program for this JOB: ${meanwhile.join(', ')}. Go on from here.\n` : '',
      '\n',
      extra.length ? `${extra.join('\n')}\n` : '',
      given,
      offer,
    ].join(''));
  }

  /** One call to the model. Its lines run while the rest of the answer still comes. `quick`: the quick press, asked at the same moment.
   *  Until it has answered no line runs, and nobody waits for it once the first line is there. Null: it went, and nothing of this answer. */
  private async answer(content: string, quick: Promise<MoonFound | null> | null): Promise<string | null> {
    this.acted = 0;
    this.dirty = false;
    this.wrote = false;
    this.blind = false;
    this.dropped = false;
    this.went.clear();
    let chain = Promise.resolve();
    const broke: unknown[] = [];
    const onLine = (line: string): void => {
      chain = chain.then(() => (broke.length ? undefined : this.line(line))).catch((error: unknown) => {
        broke.push(error);
        if (error instanceof MoonRefused) this.over.abort(); // stop a worker still streaming commands
      });
    };
    this.step(this.help ? HELP_STEP : CHOOSING_STEP);
    const asked = this.help?.why;
    const told = (text: string, failed: string[], unheard = false): void => {
      this.note({ call: this.bill.at(-1), user: content, answer: text, failed, ...(asked ? { help: asked } : {}), ...(unheard ? { unheard } : {}) });
      this.messages.push({ role: 'assistant', content: text || '(nothing)' });
    };
    const heed = { on: true };
    let held: string[] | null = quick && [];
    let began = (): void => {};
    const first = new Promise<null>((done) => { began = () => done(null); });
    const thinking = this.think((line) => {
      if (!heed.on) return;
      if (!held) return onLine(line);
      held.push(line);
      began();
    }, heed);
    /** Nothing further of this answer goes. It runs out by itself, since cutting it would cost the kept program. */
    const overtake = (unheard = false): void => {
      heed.on = false;
      this.running = true;
      this.trailing = thinking.then((late) => told(late, [], unheard)).finally(() => { this.running = false; });
      this.trailing.catch(() => {}); // the loop meets it before its next question
    };
    let text: string;
    try {
      if (quick) {
        const found = await this.wait(Promise.race([quick, first, thinking.then(() => null), this.spoken().then(() => null)]));
        const step = this.waiting ? null : this.quickStep(found);
        if (found && step) {
          this.overtaken += 1;
          this.unheard = true;
          overtake(true);
          await this.goQuick(found, step);
          return null;
        }
        const lines = held ?? [];
        held = null;
        if (!this.waiting) lines.forEach(onLine);
      }
      if (!asked && await Promise.race([thinking.then(() => false), this.spoken().then(() => true)])) {
        // The person said more. The quick press is looked for meanwhile. What ran already is finished first.
        overtake();
        await chain;
        if (broke.length) throw broke[0];
        return '';
      }
      text = await thinking;
    } catch (error) {
      await chain;
      // Cancelling the worker must not hide the gate's reason for stopping it.
      throw broke[0] instanceof MoonRefused ? broke[0] : error;
    }
    await chain;
    if (broke.length) throw broke[0];
    if (this.end && this.end === this.gaveUp) return ''; // nobody stronger is there: the worker's stop holds
    this.inRow = 0;
    told(text, this.idle() ? ['no command came'] : [...this.failed]);
    return text;
  }

  /** Whether the answer brought nothing to do; the loop above tells the worker so. */
  private idle(): boolean {
    return !(this.acted || this.end || this.open || this.waiting || this.gaveUp || this.failed.length || this.extra.length) && this.asked === null;
  }

  /** Asks the stronger model while the worker is stuck, else the worker. Without an answer of the stronger one the job goes on as before. */
  private async think(onLine: (line: string) => void, heed: { on: boolean }): Promise<string> {
    const onModel = (model: string, repeats: boolean): void => { if (!heed.on) return; this.by = { model }; this.repeats = repeats; };
    const put = (role: MoonRole): Promise<string> => this.wait(this.ask({ role, system: this.rules ?? RULES, messages: this.messages, onLine, onModel }, this.bill));
    if (!this.help) return put('work');
    this.help.asked += 1;
    try {
      const text = await put('help');
      this.gaveUp = null;
      return text;
    } catch (error) {
      this.alive();
      this.note({ helpless: String(error), code: errorCode(error) });
      this.helpless = true;
      this.help = null;
      if (!this.gaveUp) return put('work');
      this.end = this.gaveUp;
      return '';
    }
  }


}
