// Whether the whole order is done, or only a part of it. The model writes its = in the same breath as its presses, before it has
// seen what they brought, and any one press changes the page: "The beat is set" came after nothing but PLAY, and after 6 of 12
// hits (1.1.2027). The program can't read an order, so it sends the model back to the page where its word is weakest.
// Owns: which signs make a = look again, each once in a job. Never: what the page itself says against it (job-shown.ts), or an end.

import type { Read } from './job-page.ts';
import { place } from './job-shown.ts';
import type { Seen } from './job-shown.ts';
import { JobState } from './job-state.ts';
import { bare } from './words.ts';
import type { MoonLine } from './words.ts';

/** From so many different things pressed in one answer on, the worker compares the order with the page before the job ends. */
const MANY = 4;

const COMPARE = 'read first what the page shows now and compare it with every part of the JOB. Send only what is missing; if nothing is, = again';

/** A piano shows nothing when it is played: "nothing changed" had the same melody played again, by the worker or by the stronger model (1.1.2027). */
const SILENT = 'this page shows nothing for them, as a piano does not. Do not send them again. If they were all the JOB needs, = now';
/** Told like this, the worker is not stuck. */
export const isSilent = (why: string): boolean => why.includes(SILENT);

/** These lines of a page as one text to find words in. */
const among = (lines: string[]): Seen[] => [{ url: '', text: bare(lines.join(' ')), head: '', lines }];

export class JobWhole extends JobState {
  /** The things this answer pressed on the page the worker saw. */
  private readonly pressed = new Set<number>();
  /** Presses and keys of this answer, the same one twice counted twice. */
  private many = 0;
  /** A page took a whole series and showed nothing for it: the worker knows. */
  protected silent = false;
  /** Lines of this answer that begin with a thing of the page and were passed over as talk. */
  private passed: { n: number; line: string }[] = [];
  /** What the worker was sent back for already. */
  private readonly sentBack = new Set<string>();

  /** A new answer begins. */
  protected newAnswer(): void {
    this.pressed.clear();
    this.many = 0;
    this.passed = [];
  }

  /** This command goes now. */
  protected goes(c: MoonLine): void {
    if (c.do === 'press' || c.do === 'key') this.many += 1;
    if (c.do === 'press' && c.n !== undefined && c.ahead === undefined) this.pressed.add(c.n);
  }

  /** "104 is the Reply button" is a sentence, "107 bass 1" was meant as a press. The program can't tell them apart: neither goes, and a = behind it asks. */
  protected passOver(c: MoonLine, line: string): void {
    const { n } = c;
    const here = n !== undefined && this.page.order.includes(n);
    if (here) this.passed.push({ n, line: line.trim().slice(0, 80) });
    this.note({ talk: line, ...(here ? { passed: true } : {}) });
  }

  /** Lines with a number that pressed nothing, when nothing else in the answer pressed that thing. */
  protected unpressed(): string | null {
    const open = this.passed.filter(({ n, line }) => !this.pressed.has(n) && !this.sentBack.has(line));
    if (!open.length) return null;
    for (const { line } of open) this.sentBack.add(line);
    return `these lines pressed nothing: ${open.slice(0, 12).map(({ line }) => `"${line.replaceAll('"', "'")}"`).join(', ')}. A press is the number alone in its line. Send those the JOB needs, then = again`;
  }

  /** A whole series went, none of it refused, and the page looks as before. One press without an effect may have missed; a series is one the page does not show. */
  protected unseen(): string | null {
    if (this.many < MANY || this.failed.length) return null;
    this.silent = true;
    return `all ${this.many} presses of your last answer went through, and ${SILENT}`;
  }

  /** Why a = right behind presses is not believed yet, although the page took them. `before`: the page the worker decided on. */
  protected notWhole(shown: string | undefined, before: Read, now: Read): string | null {
    const open = this.unpressed();
    if (open) return open;
    if (this.sentBack.has(COMPARE)) return null;
    const stayed = now.lines.filter((l) => before.lines.includes(l));
    const fresh = now.lines.filter((l) => !before.lines.includes(l));
    const old = place(among(stayed), shown) !== null && place(among(fresh), shown) === null;
    if (!old && this.pressed.size < MANY) return null;
    this.sentBack.add(COMPARE);
    return `${old ? 'the words you give stood there before your presses and did not change, so they show nothing' : 'you wrote it before you saw what your presses brought'}: ${COMPARE}`;
  }
}
