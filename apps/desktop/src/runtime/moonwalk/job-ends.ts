// How a Moonwalk job ends: the model's word that it is done or can't be, held against the page, and the result for whoever gave it.
// Owns: which end holds, and what the result carries. Never: presses, asks a model or goes on by itself (job.ts).

import type { MoonEnd, MoonResult } from './job-result.ts';
import { linesOf, notYet, place } from './job-shown.ts';
import { JobState } from './job-state.ts';
import { bare } from './words.ts';
import type { MoonLine } from './words.ts';

export class JobEnds extends JobState {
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
        ? notYet({ page, before, now, fresh, changed, dirty: this.dirty, entered: !!this.lastOne?.enter, closed: this.lastOne?.do === 'back' || /^esc(ape)?$/i.test(this.lastOne?.keys ?? ''), shown: c.shown, stands: on !== null, woes: this.woes }) : null;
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
    return {
      ...end,
      answer: safe(end.answer),
      ...(end.claim ? { claim: safe(end.claim) } : {}),
      ...(end.plain ? { plain: safe(end.plain) } : {}),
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
      messages: this.messages,
    };
  }
}
