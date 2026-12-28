// Moonwalk's second looks as the job loop runs them: one per press, begun as early as a press can be guessed, so that nobody
// waits for one that is already there.
// Owns: which looks run, what they said, and the time they took. Never: decides on a press (guard.ts ruling) or presses; a
// guess only begins a look, a press still needs the verdict on exactly what stands there at that moment.

import { checkPress } from './check.ts';
import type { Verdict } from './guard.ts';
import { samePress } from './job-fresh.ts';
import { stateOf, weigh } from './job-press.ts';
import type { Press, Stand } from './job-press.ts';
import { likely } from './job-text.ts';
import type { MoonAsk, MoonBill } from './types.ts';

/** One line for the log: names and numbers, never a value. */
export type MoonNote = Record<string, unknown>;

interface Look {
  press: Press;
  /** Begun before anyone wanted this press. */
  soon: boolean;
  from: number;
  took: number;
  said: Promise<Verdict>;
}

export interface LooksOf {
  job: string;
  ask: MoonAsk;
  bill: MoonBill[];
  /** So many presses of a page are looked at while the model still thinks. */
  guesses: number;
  note: (x: MoonNote) => void;
}

/** An internal key only: unlike the question it also knows the full address and the target number. */
export const keyOf = ({ where, at, name, floor, press }: Press): string => JSON.stringify([where, at, name, floor, press]);
/** How a search stands in MoonPage.enter: Enter in this field starts it. */
const isSearch = (e: unknown): boolean => !!e && typeof e === 'object' && (e as { how?: unknown }).how === 'search';

export class Looks {
  /** How many were asked, and how long the job waited for them. */
  checks = 0;
  checkMs = 0;
  /** Begun early, used, and the time that saved. */
  readonly early = { begun: 0, hits: 0, saved: 0 };
  /** Still without an answer. */
  running = 0;
  /** What was pressed, and the links seen on pages before: no guess for those. */
  readonly met = new Set<string>();
  private readonly of: LooksOf;
  /** The same press on the same page is not asked twice. */
  private readonly looks = new Map<string, Look>();

  constructor(of: LooksOf) {
    this.of = of;
  }

  begin(press: Press, soon = false): Look {
    const key = keyOf(press);
    const known = this.looks.get(key);
    if (known) return known;
    // A clock may have ticked since a guess. Only an unused early look can match this way.
    if (!soon) {
      for (const [before, look] of this.looks) {
        if (look.soon && samePress(look.press, press)) {
          this.looks.delete(before);
          this.looks.set(key, look);
          return look;
        }
      }
    }
    const { job, ask, bill } = this.of;
    this.checks += 1;
    this.running += 1;
    if (soon) this.early.begun += 1;
    const from = performance.now();
    const said = checkPress({ job, press: press.press, known: press.floor, ask, bill }).finally(() => {
      this.running -= 1;
      look.took = performance.now() - from;
    });
    const look: Look = { press, soon, from, took: 0, said };
    this.looks.set(key, look);
    return look;
  }

  // A bound tab invalidates the verdict on ANY edit. Do not spend two calls on a search
  // before typing the query. A buttonless Enter also needs the actual contents of its field.
  private waitingForQuery({ page }: Stand): boolean {
    return !!page.binding && page.order.some((m) => isSearch(page.enter[m]) && page.state[m] === '""');
  }

  /** Start early only for an identifiable search button whose look can survive typing. */
  search(at: Stand): void {
    const { page } = at;
    if (page.ask || this.waitingForQuery(at)) return;
    const field = page.order.find((m) => isSearch(page.enter[m]));
    const n = page.order.find((m) => page.how[m] === 'search');
    if (n === undefined || (field !== undefined && page.state[field] !== '""')) return;
    const press = weigh(at, { do: 'press', n });
    if (press) this.begin(press, true);
  }

  /** While the model thinks, the looks at the presses the JOB speaks of most start already. */
  guess(at: Stand): void {
    const { page } = at;
    const { job, guesses, note } = this.of;
    try {
      for (const n of likely(page, job, guesses, this.met, at.last.lines)) {
        if (page.how[n] === 'search' && this.waitingForQuery(at)) continue;
        const press = weigh(at, { do: 'press', n });
        if (press) this.begin(press, true);
      }
    } catch (error) {
      note({ noGuess: error instanceof Error ? error.message : String(error) });
    }
    for (const n of page.order) if (page.to[n]) this.met.add(page.to[n]);
  }

  /** What the second look says of this press. */
  async at(press: Press): Promise<Verdict> {
    const from = performance.now();
    let look = this.begin(press);
    const early = look.soon;
    look.soon = false;
    let said = await look.said;
    const hit = early && said.does !== 'unclear';
    const waited = performance.now() - from;
    if (hit) {
      this.early.hits += 1;
      this.early.saved += Math.max(0, look.took - waited);
    }
    if (early && said.lost) {
      // Only a broken connection gets another try. An objection stays in the cache.
      this.looks.delete(keyOf(press));
      look = this.begin(press);
      said = await look.said;
    }
    const ms = performance.now() - from;
    this.checkMs += ms;
    this.of.note({ check: press.press, floor: press.floor, said, early, hit, ms: Math.round(ms), took: Math.round(look.took) });
    return said;
  }

  /** Those looked at early and never pressed, for the log. */
  noteIdle(): void {
    for (const look of this.looks.values()) {
      if (look.soon) this.of.note({ check: look.press.press, floor: look.press.floor, early: true, hit: false, ms: 0 });
    }
  }
}

/** The fields of a page as they stand, to see whether the page changed one. */
export const fieldsOf = (at: Stand): string => at.page.order.filter((n) => /^(?:field|choice|box|pick|upload)$/.test(at.page.kinds[n]))
  .map((n) => `${n} ${stateOf(at, n)}`).join('\n');
