// Moonwalk's repeat protection: what a final press was, what the pages said since, and whether a new press is the same one
// once more. A mail is not sent twice because the page was slow to show it.
// Owns: the records of final presses. Never: presses, or decides what a press costs (guard.ts).

import { readKey } from '../../shared/model/moon-keys.ts';
import { isBin, isDoing, isGone, isTrouble, isUnsure } from './guard.ts';
import { inside, nameOf, nameOnly, pathOf, stateOf } from './job-press.ts';
import type { Press, Stand } from './job-press.ts';
import { flat, quiet } from './job-text.ts';
import type { MoonPage } from './types.ts';
import type { MoonLine } from './words.ts';

/** One final press and what became of it. */
export interface Pressed {
  /** The action and the layer it was on. Button names can overlap when Enter has several candidates. */
  what: string;
  buttons: string[] | null;
  /** The row the button stood in, '' for none. */
  row: string;
  /** Every row and name on the page then: those are other people and other things, never a changed label of this one. */
  rows: string[];
  names: string[];
  /** A link that only leads somewhere. */
  link: boolean;
  /** The address the press opens by itself, and the one the page went to after it. */
  opens: string;
  landed: string;
  /** It loads the page once more. */
  loads: boolean;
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
  /** How many pages the job had seen before it went. Those from there on came after it. */
  since: number;
  /** Fields that held something: a page that empties them took the form. */
  full: number[];
  /** Compare the submitted values, not the number of times the model wrote them. */
  values: Map<number, string>;
  /** The fields that can make the same button new work: no search, and in a list only those of its own row. */
  news: Set<number>;
  edited: Set<number>;
  acted: boolean;
  changed: boolean;
  refused: boolean;
  unsure: boolean;
  hangs: boolean;
  /** The page still asked to wait when the worker went on. */
  waits: boolean;
}

/** The name of a press that says itself that it is a repetition. */
export const RETRY = /^(?:repeat|once more|erneut|nochmals?|noch einmal)(?!\p{L})|(?<!\p{L})(?:try (?:it |this )?(?:once )?again|retry|wiederholen|(?:erneut|nochmals?|noch einmal|neu) (?:versuchen|probieren)|versuch\p{L}* (?:sie )?es (?:erneut|nochmals?|noch ?(?:ein)?mal))(?!\p{L})/iu;
/** The same beside the name of what is repeated: "Send again", "Resend". */
const REPEATS = /(?<!\p{L})(?:again|resend|resubmit|once more|erneut|nochmals?|noch einmal)(?!\p{L})/iu;
const WAITS = /(?<!\p{L})(?:working on it|please wait|one moment|hold on|bitte warten|einen moment|moment bitte)(?!\p{L})/iu;
const SEARCH = /^(?:search|find|filter|suchen?|finden|filtern|durchsuchen)(?!\p{L})|(?<!\p{L})(?:search|suchen|durchsuchen|filtern)$/iu;

/** A line without the names of its things. A field the page refused stays: there the page itself speaks. */
const unnamed = (line: string): string => line.replace(/\[[^\]]*\]/g, (thing) => (/\(!/.test(thing) ? thing : ' '));

const ASKS = new RegExp(RETRY.source, 'giu');
/** Does this line say no? "Try again" alone does not: the first press may have gone through all the same. */
const refuses = (line: string): boolean => isTrouble(unnamed(line).replace(ASKS, ' '));

/** Can this line show that something worked? Not when it tells of trouble or a wait, or is only a button to do it again. */
export function isClear(line: string): boolean {
  const own = unnamed(line);
  const says = isWord(own);
  const text = says ? own : line;
  return !isTrouble(text) && !isUnsure(text) && !WAITS.test(text) && (says || !(RETRY.test(line) || REPEATS.test(line)));
}

// ---- names and rows that change after a press ----

const rowOf = (page: MoonPage, n: number): string => /in "([^]*)"$/.exec(page.what[n] ?? '')?.[1] ?? '';
/** Without its numbers: a counter is no other thing. */
const plain = (s: string): string => s.replace(/\d+/g, '#');
const tokens = (s: string): string[] => [...new Set((s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
  .map((w) => w.replace(/^re(?=(?:send|submit|order|post|publish)$)|^(?:ab|ver)(?=(?:senden|schicken)$)/u, '')))];
const isWord = (w: string): boolean => /\p{L}{2}/u.test(w);
const within = (a: string[], b: string[]): boolean => a.some(isWord) && a.every((w) => b.includes(w));
/** How much two rows have in common: any word counts more than all numbers. */
const shared = (a: string[], b: string[]): number => a.filter((w) => b.includes(w)).reduce((sum, w) => sum + (isWord(w) ? 10 : 1), 0);

const times = (rows: string[], row: string): number => rows.filter((r) => r === row).length;

/** Is it still the row of the first press, with another counter or status, or the same one in a second list? */
function sameRow(p: Pressed, now: Pressed, unclear: boolean): boolean {
  const mine = tokens(p.row);
  const its = tokens(now.row);
  const fits = within(mine, its) || within(its, mine); // "Anna" and "Anna anna@firm.example"
  // Both stood there at once: two things, unless one may be the other and nobody knows what became of the first. A row that is
  // there more often than before is not one of the old ones: two lines say "Sent" now, and one of them may be this.
  const stood = p.rows.includes(now.row) && times(now.rows, now.row) <= times(p.rows, now.row);
  const stands = now.rows.includes(p.row) && times(now.rows, p.row) >= times(p.rows, p.row);
  if (stood || stands) return fits && unclear;
  if (fits) return true;
  // The list is the same but for this one row: then it changed there.
  const inPlace = p.rows.length === now.rows.length && now.rows.every((r, i) => r === p.rows[i] || (r === now.row && p.rows[i] === p.row));
  if (unclear && inPlace) return true;
  // Another counter. In a list that moves on, "Request 14" is not "Request 12".
  if ((unclear || inPlace) && plain(p.row) === plain(now.row)) return true;
  // A changed status: "Anna Draft" is "Anna Pending" now. No other row of that page may fit as well.
  const both = mine.filter((w) => its.includes(w));
  if (!both.some((w) => unclear || isWord(w) || /\d{3}/.test(w))) return false;
  const score = shared(mine, its);
  return p.rows.every((r) => {
    if (r === p.row) return true;
    const other = tokens(r);
    // It still stands there unchanged, so it is not the one. But a new "Carl Draft" beside "Ben Draft" shares only its status.
    if (now.rows.includes(r)) return unclear || inPlace || !both.every((w) => other.includes(w));
    return unclear ? shared(other, its) <= score : shared(other, its) < score;
  });
}

/** Is `b` the button `a` once more? While nobody knows whether `a` worked, a longer or shorter name is the same one too. */
function sameName(p: Pressed, now: Pressed, a: string, b: string, unclear: boolean): boolean {
  if (a === b || (plain(a) === plain(b) && !p.names.includes(b))) return true;
  if (!REPEATS.test(b) && (!unclear || now.link)) return false;
  const mine = tokens(a);
  const its = tokens(b);
  return within(mine, its) || within(its, mine);
}

// ---- the record ----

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

/** Enter in a search that names no button may be any of them. Only the second look can tell whether it sends something. */
export const searches = ({ page }: Stand, now: Pressed, press: Press): boolean =>
  !press.floor && now.buttons?.length === 0 && press.at !== undefined && page.kinds[press.at] === 'field' && SEARCH.test(nameOnly(page, press.at));

/** The key that loads the page once more. */
function isReload(c: MoonLine): boolean {
  if (c.do !== 'key') return false;
  const { last, held } = readKey(c.keys ?? '');
  return last === 'f5' || (last === 'r' && (held & 6) !== 0);
}

/** The address a command opens by itself: a typed one, the page once more, or a link that does something. */
function opensOf({ page }: Stand, c: MoonLine, press: Press, drops: boolean): string {
  if (c.do === 'address') return flat(c.whole ?? '');
  const here = flat(page.raw ?? '');
  if (isReload(c)) return here;
  const to = press.at === undefined || drops ? '' : flat(page.to[press.at] ?? '');
  // A link to a place on this very page opens nothing; its script tells its rows apart, not its address.
  return to && isDoing(to) && to.split('#')[0] !== here.split('#')[0] ? to : '';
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
  const drops = isGone(press.name) || (!!c.to && isBin(nameOnly(page, c.to)));
  const row = press.at === undefined || page.ask || page.kinds[press.at] === 'field' ? '' : rowOf(page, press.at);
  const listed = !!row && page.order.some((n) => nameOnly(page, n) === press.name && rowOf(page, n) !== row);
  const values = submitted(at);
  return {
    what,
    buttons,
    row,
    rows: page.order.map((n) => rowOf(page, n)).filter(Boolean),
    names: page.order.map((n) => nameOnly(page, n)),
    link: press.at !== undefined && !!page.to[press.at] && !isDoing(page.to[press.at] ?? ''),
    opens: opensOf(at, c, press, drops),
    landed: '',
    loads: isReload(c),
    repeated: false,
    name: press.name,
    url: page.raw ?? '',
    path: pathOf(page),
    sure: press.floor === 'final',
    drops,
    before: new Set(last.lines),
    quiet: quiet(last).lines.join('\n'),
    since: 0,
    full: page.order.filter((n) => page.kinds[n] === 'field' && (at.typed.has(n) || !/^(?:""|empty)/.test(page.state[n] ?? '""'))),
    values,
    news: new Set([...values.keys()].filter((n) => !SEARCH.test(nameOnly(page, n)) && (!listed || rowOf(page, n) === row))),
    edited: new Set(),
    acted: false,
    changed: false,
    refused: false,
    unsure: false,
    hangs: false,
    waits: false,
  };
}

/** What the page says since this final press: whether it did something, was refused, or hangs. */
export function watch(at: Stand, p: Pressed): void {
  const { page, last } = at;
  const fresh = last.lines.filter((l) => !p.before.has(l));
  // What the worker did next changes the page too. That is no sign that this press worked.
  if (!p.acted) {
    if (!p.edited.size && (page.raw !== p.url || quiet(last).lines.join('\n') !== p.quiet
      || p.full.some((n) => !page.order.includes(n) || page.state[n] === '""'))) p.changed = true;
    if (page.raw !== p.url) p.landed = flat(page.raw ?? '');
    p.waits = fresh.some((l) => WAITS.test(l));
  }
  if (fresh.some(isUnsure)) {
    p.unsure = true;
    if (fresh.some((l) => isUnsure(l) && isTrouble(l))) p.hangs = true;
  } else if (!p.acted && !p.edited.size && !p.waits) {
    // A button that is called "Try again" now says nothing about the first press.
    if (fresh.some(refuses)) p.refused = true;
    else if (fresh.some((l) => isTrouble(unnamed(l)))) p.unsure = p.hangs = true;
  }
}

/** Nobody can tell whether it worked. */
export const isOpen = (p: Pressed): boolean => !p.refused && (!p.changed || p.hangs || p.unsure || p.waits);

/** The page refused it, and a value the worker wrote since is another one now. */
const corrected = (p: Pressed, now: Pressed): boolean => p.refused
  && [...p.edited].some((n) => now.values.has(n) && now.values.get(n) !== p.values.get(n));

/** A later final press took the place of this one. */
export const madeGood = (pressed: readonly Pressed[], p: Pressed): boolean =>
  pressed.slice(pressed.indexOf(p) + 1).some((q) => q.row === p.row || !q.row || !p.row);

/**
 * What a nameless "Try again" would repeat: a press nobody knows the end of, one the page refused while nothing was
 * corrected, or the last one.
 */
export const retried = (pressed: readonly Pressed[], now: Pressed): Pressed | undefined => pressed.find((p) => isOpen(p)
  || (p.refused ? !madeGood(pressed, p) && (p.unsure || !corrected(p, now)) : !p.acted));

/**
 * Is this the same final press once more? It goes again after the page refused it and something was corrected, or when the
 * first one showed what it did and there is new work since. While nobody knows whether the first one worked, the same button
 * on another page or under a changed name is the same press too.
 */
export function twice(p: Pressed, now: Pressed): boolean {
  const unclear = p.hangs || p.unsure || (!p.refused && (!p.changed || p.waits));
  // An address does its work whichever way it is opened, also when the first press only led to it.
  if (now.opens && (now.opens === p.opens || (now.opens === p.landed && (isDoing(now.opens) || unclear)))) return unclear || !corrected(p, now);
  // Loading a page once more sends again what led to it. Its address need not have changed for that.
  if (now.loads && unclear && now.opens === (p.landed || flat(p.url))) return true;
  const names = now.buttons;
  // "Send again" in a new window is the same press. Delete in the window that Delete opened is not.
  const repeats = !!names?.some((n) => REPEATS.test(n));
  if (p.what !== now.what && !(repeats && (p.buttons || (p.opens && unclear)))) return false;
  if (p.path !== now.path && !unclear) return false;
  if (p.buttons && names) {
    if (p.row && now.row && p.row !== now.row && (p.drops || !sameRow(p, now, unclear))) return false;
    if (p.buttons.length && names.length && !p.buttons.some((a) => names.some((b) => sameName(p, now, a, b, unclear)))) return false;
  }
  if (unclear) return true;
  // A page may empty the form itself. Only a value we actually edited can be a correction or a new message.
  for (const n of p.edited) {
    if (!now.values.has(n) || now.values.get(n) === p.values.get(n)) continue;
    if (p.refused || (now.news.has(n) && (p.news.has(n) || !p.values.has(n)))) return false;
  }
  if (p.refused) return true;
  if (p.drops && p.acted) return false;
  // A changed counter or query is not new work, even for a fieldless button only the second look judged final.
  if (p.buttons) return true;
  return (p.sure || now.sure) && p.url === now.url;
}
