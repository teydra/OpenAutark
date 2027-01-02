// Moonwalk's end of a job: does the page show what the model calls done?
// Owns: where the shown words stand, and why a press and its answer in one breath are not believed yet. Never: ends a job.

import { inside, isTrouble } from './job-page.ts';
import type { Read } from './job-page.ts';
import { quiet } from './job-text.ts';
import type { MoonPage } from './types.ts';
import { bare, changes } from './words.ts';

/** A page the job saw. `text`: its words only, to find a piece in it. */
export interface Seen { url: string; text: string; head: string; lines: string[] }

const pieces = (shown = ''): string[] => shown.split(/\]\s*\[|\n| [|/] /).map(bare).filter(Boolean);

/** The newest page these words stand on, whole or in pieces. */
export function place(seen: readonly Seen[], shown: string | undefined): Seen | null {
  const want = bare(shown ?? '');
  if (!shown || !want) return null;
  const all = pieces(shown);
  return seen.findLast((s) => s.text.includes(want)) ?? seen.findLast((s) => all.every((p) => s.text.includes(p))) ?? null;
}

/** The whole lines of that page the shown words stand in, its title included: a piece of a line may say the opposite of the line. */
export function linesOf(on: Seen, shown: string): string {
  const all = [on.head, ...on.lines];
  const holds = (from: number, to: number, want: string): boolean => bare(all.slice(from, to).join(' ')).includes(want);
  const around = (want: string): string[] => {
    let from = 0;
    let to = all.length;
    if (!holds(from, to, want)) return [];
    for (let s = to; s >= 1; s = Math.floor(s / 2)) while (to - s > from && holds(from, to - s, want)) to -= s;
    for (let s = to - from; s >= 1; s = Math.floor(s / 2)) while (from + s < to && holds(from + s, to, want)) from += s;
    return all.slice(from, to);
  };
  const whole = around(bare(shown));
  return [...new Set(whole.length ? whole : pieces(shown).flatMap(around))].map((l) => l.replace(/\[(?:\w+ )?\d{3,4} ?/g, '[')).join(' | ');
}

/** The page looks as it did before the presses. */
export const UNMOVED = 'nothing changed on the page, it does not show yet that this is done';

export interface AfterPress {
  page: MoonPage;
  /** The page the model decided on, and the page now with its new lines. */
  before: Read;
  now: Read;
  fresh: readonly string[];
  changed: boolean;
  /** The last command pressed something, it did not only write. */
  dirty: boolean;
  /** The last command was Enter in a field. */
  entered: boolean;
  /** The last command only closed something or went back, and the order it is at took more than that. */
  closed: boolean;
  shown: string | undefined;
  /** Whether those words stand on a page. */
  stands: boolean;
  /** Trouble the page told earlier and still shows. */
  woes: ReadonlySet<string>;
}

/** The last press and the answer came together: why the page does not show yet that it took it, else null. */
export function notYet({ page, before, now, fresh, changed, dirty, entered, closed, shown, stands, woes }: AfterPress): string | null {
  if (page.ask) return 'the page asks something first';
  if (page.pending) return 'the page is still working on it';
  if (inside(now) && (!inside(before) || now.head !== before.head)) return 'a window opened';
  if (now.login && !before.login) return 'the site asks for a login now, so it may not have taken it';
  const bad = [...fresh.filter(isTrouble), ...now.lines.filter((l) => woes.has(l))];
  if (bad.length) return `the page says "${bad[0].slice(0, 120)}"`;
  const same = before.head === now.head && (dirty ? changes(quiet(before), quiet(now)) : changes(before, now)) === null;
  if (!changed || same) return UNMOVED;
  if (shown && !stands) return 'the words you give do not stand on the page';
  if (closed) return 'that went and only closed something: read first what lies behind it, then = again if this was all'; // its words may stand there since before
  return entered && !shown ? 'read first what Enter brought' : null;
}
