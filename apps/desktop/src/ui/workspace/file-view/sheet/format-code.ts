// A number format as a spreadsheet stores it, "#,##0.00 [$€-407];[Red]-#,##0.00 [$€-407]", taken apart (24.12.2026): up to four
// sections with ";" between them (more than zero, less than zero, zero, words), each a row of signs. The same letter means two
// things in it: m is a month in d/m/yy and a minute in h:mm, a point parts decimals in 0.00 and is a plain point in dd.mm.yyyy.
// Owns: sections, their conditions, colours and languages, and what each sign is. Never: a value, or how a sign is drawn
// (number-format.ts, dates.ts).

import { languageTag } from './language.ts';

export type Sign =
  | { kind: 'words'; text: string }
  /** A place for a digit: 0 always, # when there is one, ? else as wide as one. */
  | { kind: 'digit'; mark: '0' | '#' | '?' }
  | { kind: 'point' }
  | { kind: 'comma' }
  | { kind: 'percent' }
  /** E+00 */
  | { kind: 'power'; plus: boolean }
  /** The line of a fraction; `fixed` for a fraction of eighths. */
  | { kind: 'over'; fixed?: number }
  | { kind: 'general' }
  /** Where the cell's own words go. */
  | { kind: 'entry' }
  /** y m d h s, and n for a minute; `whole` counts on past a day (30:15). */
  | { kind: 'time'; unit: 'y' | 'm' | 'd' | 'h' | 'n' | 's'; size: number; whole?: boolean }
  /** So many digits of a second. */
  | { kind: 'split'; size: number }
  /** AM or PM. */
  | { kind: 'half'; short: boolean };

export interface Condition { sign: '<' | '<=' | '>' | '>=' | '=' | '<>'; than: number }

export interface Section {
  signs: Sign[];
  /** Holds a day or an hour, so its number is a point in time. */
  moment: boolean;
  /** The PC's own long date or time instead of the signs. */
  system?: 'date' | 'time';
  condition?: Condition;
  /** A colour's name ('red') or its number in the old list of 56. */
  ink?: string | number;
  /** For the names of months and days, when the format names one. */
  language?: string;
}

const COLOURS = /^(black|blue|cyan|green|magenta|red|white|yellow)$/i;
const CODE_MAX = 1_000;

/** The sections of a code; undefined for one that is empty or absurdly long. */
export function readCode(code: string): Section[] | undefined {
  if (!code || code.length > CODE_MAX) return undefined;
  const sections: string[] = [];
  let from = 0;
  for (let at = 0; at < code.length; at++) {
    const ch = code[at];
    if (ch === '"') at = closing(code, at, '"');
    else if (ch === '[') at = closing(code, at, ']');
    else if (ch === '\\' || ch === '_' || ch === '*') at++;
    else if (ch === ';') { sections.push(code.slice(from, at)); from = at + 1; }
  }
  sections.push(code.slice(from));
  return sections.slice(0, 4).map(readSection);
}

/** Where what opens at `at` closes; the end of the code when it never does. */
function closing(code: string, at: number, mark: string): number {
  const end = code.indexOf(mark, at + 1);
  return end < 0 ? code.length : end;
}

function readSection(code: string): Section {
  const section: Section = { signs: [], moment: false };
  const { signs } = section;
  const words = (text: string) => {
    const last = signs.at(-1);
    if (last?.kind === 'words') last.text += text;
    else if (text) signs.push({ kind: 'words', text });
  };
  for (let at = 0; at < code.length;) {
    const ch = code[at];
    if (ch === '"') { const end = closing(code, at, '"'); words(code.slice(at + 1, end)); at = end + 1; continue; }
    if (ch === '\\') { words(code[at + 1] ?? ''); at += 2; continue; }
    // a gap as wide as the next letter; a letter that fills the cell, of which one blank is enough here
    if (ch === '_') { words(' '); at += 2; continue; }
    if (ch === '*') { if (code[at + 1] === ' ') words(' '); at += 2; continue; }
    if (ch === '[') { const end = closing(code, at, ']'); bracket(code.slice(at + 1, end), section, words); at = end + 1; continue; }
    const rest = code.slice(at, at + 8);
    if (/^general/i.test(rest)) { signs.push({ kind: 'general' }); at += 7; continue; }
    const half = /^(am\/pm|a\/p)/i.exec(rest);
    if (half) { signs.push({ kind: 'half', short: half[0].length === 3 }); at += half[0].length; continue; }
    if (/^e[+-]/i.test(rest)) { signs.push({ kind: 'power', plus: code[at + 1] === '+' }); at += 2; continue; }
    const letter = ch.toLowerCase();
    if ('ymdhseag'.includes(letter)) {
      let end = at + 1;
      while (end < code.length && code[end].toLowerCase() === letter) end++;
      const size = end - at;
      if (letter === 'a') { if (size > 2) signs.push({ kind: 'time', unit: 'd', size: size === 3 ? 3 : 4 }); else words(code.slice(at, end)); } // a weekday in East Asian files
      else if (letter === 'e') signs.push({ kind: 'time', unit: 'y', size: 4 });
      else if (letter !== 'g') signs.push({ kind: 'time', unit: letter as 'y', size });
      at = end;
      continue;
    }
    if (ch === '0' || ch === '#' || ch === '?') signs.push({ kind: 'digit', mark: ch });
    else if (ch === '.') signs.push({ kind: 'point' });
    else if (ch === ',') signs.push({ kind: 'comma' });
    else if (ch === '%') signs.push({ kind: 'percent' });
    else if (ch === '@') signs.push({ kind: 'entry' });
    else if (ch === '/') {
      const fixed = /^[1-9]\d{0,3}/.exec(code.slice(at + 1, at + 5));
      const count = signs.at(-1)?.kind === 'digit' && fixed ? Number(fixed[0]) : undefined;
      signs.push({ kind: 'over', ...(count ? { fixed: count } : {}) });
      if (count) at += fixed![0].length;
    } else words(ch);
    at++;
  }
  section.moment = signs.some((sign) => sign.kind === 'time' || sign.kind === 'half') || !!section.system;
  if (section.moment) section.signs = momentSigns(signs);
  return section;
}

/** What stands in [ ]: a colour, a condition, a currency with its language, hours that count on. */
function bracket(inner: string, section: Section, words: (text: string) => void): void {
  if (inner[0] === '$') {
    const dash = inner.indexOf('-');
    words(inner.slice(1, dash < 0 ? undefined : dash));
    if (dash < 0) return;
    const code = inner.slice(dash + 1);
    if (/^(f800|x-sysdate)/i.test(code)) section.system = 'date';
    else if (/^(f400|x-systime)/i.test(code)) section.system = 'time';
    else section.language = languageTag(code) ?? section.language;
    return;
  }
  if (/^(h+|m+|s+)$/i.test(inner)) {
    const unit = inner[0].toLowerCase() as 'h' | 'm' | 's';
    section.signs.push({ kind: 'time', unit: unit === 'm' ? 'n' : unit, size: inner.length, whole: true });
    return;
  }
  const condition = /^\s*(<=|>=|<>|<|>|=)\s*(-?\d+(?:\.\d+)?(?:E[+-]?\d+)?)\s*$/i.exec(inner);
  if (condition) { section.condition = { sign: condition[1] as '<', than: Number(condition[2]) }; return; }
  if (COLOURS.test(inner)) { section.ink = inner.toLowerCase(); return; }
  const numbered = /^colou?r\s*(\d{1,2})$/i.exec(inner);
  if (numbered) section.ink = Number(numbered[1]);
}

/** The signs of a date or a time: which m are minutes, which point begins the parts of a second, and the rest as plain words. */
function momentSigns(signs: Sign[]): Sign[] {
  const out: Sign[] = [];
  const times = signs.filter((sign) => sign.kind === 'time');
  for (let at = 0; at < signs.length; at++) {
    const sign = signs[at];
    if (sign.kind === 'time') {
      const place = times.indexOf(sign);
      const minute = sign.unit === 'm' && sign.size < 3 && (times[place - 1]?.unit === 'h' || times[place + 1]?.unit === 's');
      out.push(minute ? { ...sign, unit: 'n' } : sign);
    } else if (sign.kind === 'point') {
      let size = 0;
      while (isZero(signs[at + 1 + size])) size++;
      const last = out.at(-1);
      if (size && last?.kind === 'time' && last.unit === 's') { out.push({ kind: 'split', size: Math.min(3, size) }); at += size; }
      else out.push({ kind: 'words', text: '.' });
    } else if (sign.kind === 'digit') out.push({ kind: 'words', text: sign.mark });
    else if (sign.kind === 'comma') out.push({ kind: 'words', text: ',' });
    else if (sign.kind === 'percent') out.push({ kind: 'words', text: '%' });
    else out.push(sign);
  }
  return out;
}

const isZero = (sign: Sign | undefined): boolean => sign?.kind === 'digit' && sign.mark === '0';
