// Moonwalk's repeat protection: what a final press was, what the pages said since, and whether a new press is the same one
// once more. A mail is not sent twice because the page was slow to show it.
// Owns: the records of final presses. Never: presses, or decides what a press costs (guard.ts).

import { isBin, isGone, isTrouble, isUnsure } from './guard.ts';
import { inside, nameOf, nameOnly, pathOf } from './job-press.ts';
import type { Press, Stand } from './job-press.ts';
import { quiet } from './job-text.ts';
import type { MoonLine } from './words.ts';

/** One final press and what became of it. */
export interface Pressed {
  /** The press itself: the same words mean the same press. */
  what: string;
  name: string;
  url: string;
  path: string;
  /** The lists know it as final, not only the look. */
  sure: boolean;
  /** It takes something away: a list has many rows for that. */
  drops: boolean;
  before: Set<string>;
  quiet: string;
  /** Fields that held something: a page that empties them took the form. */
  full: number[];
  /** Since then: something was written, something was pressed, the page changed, refused it, is not sure, hangs. */
  wrote: boolean;
  acted: boolean;
  changed: boolean;
  refused: boolean;
  unsure: boolean;
  hangs: boolean;
}

/** The name of a press that says itself that it is a repetition. */
export const RETRY = /^(?:try (?:it )?again|retry|repeat|once more|erneut|nochmals?|noch einmal|wiederholen)(?!\p{L})/iu;

/** What a final press was, so that the same one is known again. */
export function record(at: Stand, c: MoonLine, press: Press): Pressed {
  const { page, last } = at;
  const what = [
    c.do,
    c.keys ?? c.whole ?? nameOf(page, c.n),
    c.keys && page.focus ? nameOf(page, page.focus) : '',
    c.to ? nameOf(page, c.to) : '',
    inside(last),
    page.ask ? press.press.window : '',
  ].join('\n');
  return {
    what,
    name: press.name,
    url: page.raw ?? '',
    path: pathOf(page),
    sure: press.floor === 'final',
    drops: isGone(press.name) || (!!c.to && isBin(nameOnly(page, c.to))),
    before: new Set(last.lines),
    quiet: quiet(last).lines.join('\n'),
    full: page.order.filter((n) => page.kinds[n] === 'field' && (at.typed.has(n) || !/^(?:""|empty)/.test(page.state[n] ?? '""'))),
    wrote: false,
    acted: false,
    changed: false,
    refused: false,
    unsure: false,
    hangs: false,
  };
}

/** What the page says since this final press: whether it did something, was refused, or hangs. */
export function watch(at: Stand, p: Pressed): void {
  const { page, last } = at;
  if (!p.wrote && (page.raw !== p.url || quiet(last).lines.join('\n') !== p.quiet
    || p.full.some((n) => !page.order.includes(n) || page.state[n] === '""'))) p.changed = true;
  const fresh = last.lines.filter((l) => !p.before.has(l));
  if (fresh.some(isUnsure)) {
    p.unsure = true;
    if (fresh.some((l) => isUnsure(l) && isTrouble(l))) p.hangs = true;
  } else if (!p.acted && !p.wrote && fresh.some(isTrouble)) {
    p.refused = true;
  }
}

/** Nobody can tell whether it worked. */
export const isOpen = (p: Pressed): boolean => !p.refused && (!p.changed || p.hangs || p.unsure);

/**
 * Is this the same final press once more? It goes again after the page refused it and something was corrected, or when the
 * first one showed what it did and there is new work since.
 */
export function twice(p: Pressed, now: Pressed): boolean {
  if (p.what !== now.what || !(p.path === now.path || p.unsure || p.hangs)) return false;
  const corrected = p.refused && p.wrote && !p.unsure;
  const newWork = p.changed && !p.hangs && !p.unsure
    && (!(p.sure || now.sure) || p.wrote || p.url !== now.url || (p.drops && p.acted));
  return !corrected && !newWork;
}
