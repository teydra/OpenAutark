// Moonwalk's repeat protection: what a final press was, what the pages said since, and whether a new press is the same one
// once more. A mail is not sent twice because the page was slow to show it.
// Owns: the records of final presses. Never: presses, or decides what a press costs (guard.ts).

import { readKey } from '../../shared/model/moon-keys.ts';
import { isBin, isGone, isTrouble, isUnsure } from './guard.ts';
import { inside, nameOf, nameOnly, pathOf, stateOf } from './job-press.ts';
import type { Press, Stand } from './job-press.ts';
import { quiet } from './job-text.ts';
import type { MoonLine } from './words.ts';

/** One final press and what became of it. */
export interface Pressed {
  /** The action and the layer it was on. Button names can overlap when Enter has several candidates. */
  what: string;
  buttons: string[] | null;
  row: unknown;
  repeated: boolean;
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
  /** Compare the submitted values, not the number of times the model wrote them. */
  values: Map<number, string>;
  edited: Set<number>;
  acted: boolean;
  changed: boolean;
  refused: boolean;
  unsure: boolean;
  hangs: boolean;
}

/** The name of a press that says itself that it is a repetition. */
export const RETRY = /^(?:try (?:it )?again|retry|repeat|once more|erneut|nochmals?|noch einmal|wiederholen)(?!\p{L})/iu;

/**
 * The button the job would press, not how the worker spelled the command. Without a form, Enter may operate
 * any of the buttons beside the field. An empty list means no button can be ruled out; null means not a button.
 */
function buttonsOf({ page }: Stand, c: MoonLine, press: Press): string[] | null {
  // open() binds a visible link to its button. Typing its address cannot spend a second press.
  if (c.do === 'address' && press.at !== undefined) return [press.name];
  const key = c.do === 'key' ? readKey(c.keys ?? '').last : '';
  const n = c.enter ? c.n : page.focus;
  if (c.enter || key === 'enter') {
    if (n === null || n === undefined) return [];
    if (page.kinds[n] === 'field') {
      const e = page.enter[n];
      if (Array.isArray(e)) return e.filter((x): x is string => typeof x === 'string');
      if (e === null || e === undefined) return [];
    }
    return [press.name];
  }
  if (key === 'space' && n !== null && n !== undefined && page.kinds[n] !== 'choice') return [press.name];
  return /^(?:press|double|right)$/.test(c.do) ? [press.name] : null;
}

function submitted(at: Stand): Map<number, string> {
  const { page } = at;
  const values = new Map<number, string>();
  for (const n of page.order) {
    if (!/^(?:field|choice|box|pick|upload)$/.test(page.kinds[n])) continue;
    const value = stateOf(at, n);
    values.set(n, page.kinds[n] === 'choice' ? value.replace(/^("[^"]*") of [^]*$/, '$1') : value);
  }
  return values;
}

/** Also check fields outside the ten nearest ones shown to the judge. A correction can disappear during the check. */
export function sameValues(at: Stand, p: Pressed): boolean {
  const values = submitted(at);
  if (values.size !== p.values.size) return false;
  for (const [n, value] of values) if (p.values.get(n) !== value) return false;
  return true;
}

/** What a final press was, so that the same one is known again. */
export function record(at: Stand, c: MoonLine, press: Press): Pressed {
  const { page, last } = at;
  const buttons = buttonsOf(at, c, press);
  const action = buttons ? 'button' : [c.do, c.keys ?? c.whole ?? nameOf(page, c.n),
    c.keys && page.focus ? nameOf(page, page.focus) : '', nameOf(page, c.to)];
  const what = JSON.stringify([action, inside(last), page.ask ? press.press.window : null]);
  return {
    what,
    buttons,
    row: press.at !== undefined && page.kinds[press.at] === 'field' ? undefined : press.press.row,
    repeated: false,
    name: press.name,
    url: page.raw ?? '',
    path: pathOf(page),
    sure: press.floor === 'final',
    drops: isGone(press.name) || (!!c.to && isBin(nameOnly(page, c.to))),
    before: new Set(last.lines),
    quiet: quiet(last).lines.join('\n'),
    full: page.order.filter((n) => page.kinds[n] === 'field' && (at.typed.has(n) || !/^(?:""|empty)/.test(page.state[n] ?? '""'))),
    values: submitted(at),
    edited: new Set(),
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
  if (!p.edited.size && (page.raw !== p.url || quiet(last).lines.join('\n') !== p.quiet
    || p.full.some((n) => !page.order.includes(n) || page.state[n] === '""'))) p.changed = true;
  const fresh = last.lines.filter((l) => !p.before.has(l));
  if (fresh.some(isUnsure)) {
    p.unsure = true;
    if (fresh.some((l) => isUnsure(l) && isTrouble(l))) p.hangs = true;
  } else if (!p.acted && !p.edited.size && fresh.some(isTrouble)) {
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
  const names = now.buttons;
  if (p.buttons && names) {
    if (p.row && now.row && p.row !== now.row) {
      // Sorting by sent count can change both the digits and the position of the same recipient.
      if (p.drops || typeof p.row !== 'string' || typeof now.row !== 'string'
        || p.row.replace(/\d+/g, '#') !== now.row.replace(/\d+/g, '#')) return false;
    }
    if (p.buttons.length && names.length && !p.buttons.some((name) => names.includes(name))) return false;
  }
  if (p.hangs || p.unsure || (!p.refused && !p.changed)) return true;
  // A page may empty the form itself. Only a value we actually edited can be a correction or a new message.
  for (const n of p.edited) if (now.values.has(n) && now.values.get(n) !== p.values.get(n)) return false;
  if (p.refused) return true;
  if (p.drops && p.acted) return false;
  // A changed counter or query is not new work, even for a fieldless button only the second look judged final.
  if (p.buttons) return true;
  return (p.sure || now.sure) && p.url === now.url;
}
