// How a Moonwalk job ends: the model's word that it is done or can't be, held against the page, and the result for whoever gave it.
// Owns: which end holds, and what the result carries. Never: presses, asks a model or goes on by itself (job.ts).

import { WorkforceError } from '../../shared/errors.ts';
import { MoonRefused } from './job-refused.ts';
import type { MoonEnd, MoonResult } from './job-result.ts';
import { linesOf, notYet, place, UNMOVED } from './job-shown.ts';
import { handsOn, told } from './display.ts';
import { Stopped } from './job-state.ts';
import { errorCode } from './job-story.ts';
import { JobWhole } from './job-whole.ts';
import { padNames, showsPad } from './pad.ts';
import { quote } from '../../shared/model/moon-look.ts';
import { bare, inGerman } from './words.ts';
import type { MoonLine } from './words.ts';

/** Steps that change nothing, as job-action.ts `didOf` writes them. */
const LEFT = /^(?:went back|went to the home screen|scrolled .*|pressed the key "esc(?:ape)?")$/i;

/** The end after an error: refused, stopped from outside, or broken off. */
export function brokeOff(error: unknown): MoonEnd {
  if (error instanceof MoonRefused) return { end: 'stopped', code: 'refused', fixed: true, answer: error.message };
  if (error instanceof Stopped) {
    return {
      end: 'stopped', code: 'from_outside', plain: 'You stopped it.',
      answer: 'The job was stopped from outside. The step under way may have gone through; what stands below was done before it, nothing after it.',
    };
  }
  const why = error instanceof Error ? error.message : String(error);
  const unseated = error instanceof WorkforceError && error.details?.moonwalk === 'no_account';
  return {
    end: 'broke', code: unseated ? 'no_account' : errorCode(error), answer: `The work broke off (${why.slice(0, 200)}). The step under way may have gone through; what stands below was done before it, nothing after it.`,
    plain: unseated ? 'I had to stop here: none of your connected AI accounts can go on right now. You can connect another one in Settings › Models.' : `Something went wrong: ${why.slice(0, 200)}`,
  };
}

export class JobEnds extends JobWhole {
  /** It was asked once about a number that is typed and not handed on. */
  private unsent = false;

  /** Says which pad is in front, before what was typed is used. */
  protected onPad(): void {
    if (showsPad(this.page)) this.typed.on(`${this.place()} ${padNames(this.page)}`);
  }

  /**
   * A number stands on the pad and its Send or Call was never pressed: "Sending 264.90 euros" was the answer after the display had held
   * the first Send back (30.12.2026). Asked once, since a job may only want it typed.
   */
  private notHandedOn(): string | null {
    const { page } = this;
    this.onPad();
    if (this.unsent || !this.typed.text) return null;
    const n = page.order.find((one) => handsOn(page, one));
    if (n === undefined) return null;
    this.unsent = true;
    const button = quote(page.names[n] ?? '');
    return `${button} was not pressed, so nothing went out. If the JOB wants it, look at the number and press it now; if not, answer again and say that it is not pressed`;
  }

  /** The last step only closed or left something. Where words said while the job ran took nothing but that ("go back"), it is what was asked for.
   *  A first order looks once more: "Tea is in the basket." came after nothing but an Esc. */
  private onlyLeft(): boolean {
    const { lastOne, did, last } = this;
    if (lastOne?.do !== 'back' && lastOne?.do !== 'home' && !/^esc(ape)?$/i.test(lastOne?.keys ?? '')) return false;
    return !last || did.slice(last.did).some((one) => !LEFT.test(one));
  }

  /** The model says the job is done, or that it can't be. */
  protected async finish(c: MoonLine, how: 'done' | 'stop'): Promise<void> {
    const { page, at } = this;
    // A worker can answer a question or describe a draft in any language. Its words cannot
    // verify a final action, even if they quote a delivery status that really is on the page.
    const end = how === 'stop' ? 'stopped' : 'answer';
    const says = how === 'stop' ? { code: 'gave_up', answer: 'The worker ended the job here.', claim: c.text, plain: c.text } : { code: 'done', answer: c.text ?? '' };
    if (this.acted) {
      // It answers in the same breath as its last press: the page has to show that it took it.
      const before = this.lastFull ?? at.last;
      const changed = await this.settle();
      const now = await this.look();
      const fresh = now.lines.filter((l) => !before.lines.includes(l));
      const on = place(this.seen, c.shown);
      const no = how === 'done'
        ? notYet({ page, before, now, fresh, changed, dirty: this.dirty, entered: !!this.lastOne?.enter, closed: this.onlyLeft(), shown: c.shown, stands: on !== null, woes: this.woes }) : null;
      this.dirty = false;
      const open = how === 'done' ? this.notHandedOn() : null;
      if (open) {
        this.failed.push(`= : ${open}`);
        return;
      }
      const known = this.silent; // told once; a = behind a series holds then
      const unseen = no === UNMOVED ? this.unseen() : null;
      if (no && !(unseen && known)) {
        this.failed.push(unseen ?? `= : ${no}`);
        return;
      }
      const part = how === 'done' && !unseen ? this.notWhole(c.shown, before, now) : null;
      if (part) {
        this.failed.push(`= : ${part}`);
        return;
      }
      const said = fresh.filter((l) => !/^\[/.test(l) && !/^#/.test(l) && !/ \| /.test(l) && l.length < 200).slice(0, 2);
      this.end = { end, ...says, said, shown: on && linesOf(on, c.shown ?? '') };
      return;
    }
    const open = how === 'done' ? this.notHandedOn() ?? this.unpressed() : null;
    if (open) {
      this.failed.push(open);
      return;
    }
    const want = bare(c.shown ?? '');
    const on = place(this.seen, c.shown);
    if (how === 'done' && want && !on && !this.told) {
      this.told = true;
      const silent = this.did.some((one) => !LEFT.test(one)) // a beat that plays, a drawing, a lit button: a made-up quote ended such a job as not confirmed
        ? '. If the JOB wanted something done and no words show it (a sound, a drawing, a lit button), answer again without words of the page and say only what you did and see' : '';
      this.failed.push(`these words do not stand on any page you saw; give words exactly as they stand there, or look again${silent}`);
      return;
    }
    if (how === 'done' && want && !on) { // told once and still nowhere: it would only be the model's word
      this.end = {
        end: 'stopped', code: 'not_shown', answer: 'The worker gave an answer, but no page I saw shows what it cites.', claim: c.text, shown: null,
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

  protected async result(end: MoonEnd): Promise<MoonResult> {
    const { page, at } = this;
    const paid = [...this.bill]; // what is cancelled now adds nothing any more
    let where: unknown = null;
    if (end.shown && end.shownAt === page.url && !this.over.signal.aborted) {
      where = await this.wait(page.find(end.shown.replace(/[[\]|]/g, ' ').trim())).catch(() => null);
    }
    const safe = (x: string): string => page.safe(x);
    const plain = end.end === 'answer' ? told(end.answer, this.out, inGerman(this.job)) ?? end.plain : end.plain;
    const handed = this.out.map(({ button, shown }) => (shown === null
      ? `When ${quote(button)} was pressed, the number on the display could not be read.` : `When ${quote(button)} was pressed, the display showed ${quote(shown)}.`));
    return {
      ...end,
      ...(handed.length ? { handed: handed.map(safe) } : {}),
      answer: safe(end.answer),
      ...(end.claim ? { claim: safe(end.claim) } : {}),
      ...(plain ? { plain: safe(plain) } : {}),
      ...(end.shown ? { shown: safe(end.shown) } : {}),
      ...(end.shownAt ? { shownAt: safe(end.shownAt) } : {}),
      ...(end.said ? { said: end.said.map(safe) } : {}),
      where,
      did: this.did.map(safe),
      url: safe(page.url || this.start || ''),
      title: at.last.head.split('\n')[0],
      ms: Math.round(performance.now() - this.t0),
      dollars: this.spent(),
      calls: paid.length,
      bill: paid,
      messages: this.messages.map(({ role, content }) => ({ role, content })),
    };
  }
}
