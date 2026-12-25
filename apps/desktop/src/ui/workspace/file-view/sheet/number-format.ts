// A cell reads as in its program (24.12.2026): the file stores 1234.5 and "#,##0.00", the person knows 1.234,50. A format is
// taken apart once (format-code.ts) and then used for every cell that has it. Where Excel and a careful reader could disagree,
// a minus is kept: a loss that looks like a gain is the one mistake nobody forgives in a table of money.
// Owns: which section a value takes, its sign and colour, digits, thousands, percent, powers of ten and fractions.
// Never: days and hours (dates.ts), or a value it cannot format - that one shows as a plain number, not as nothing.

import { decimalOf, general, rounded, shifted } from './digits.ts';
import { drawMoment } from './dates.ts';
import { readCode, type Condition, type Section, type Sign } from './format-code.ts';
import type { Language } from './language.ts';

export interface Shown {
  text: string;
  /** The colour the format asks for: its name, or its number in the old list of 56. */
  ink?: string | number;
}

export interface NumberFormat {
  number(value: number): Shown;
  /** A cell of words: most formats leave them as they are. */
  words(text: string): Shown;
  /** Its numbers are points in time. */
  moment: boolean;
}

/** As wide as a digit, where a format keeps the place of one. */
const BLANK = '\u2007';

/** The format of `code`; "General" for one that cannot be read. */
export function numberFormat(code: string, language: Language, date1904 = false): NumberFormat {
  const sections = readCode(code) ?? readCode('General')!;
  const last = sections[sections.length - 1];
  const own = sections.length === 4 ? last : last.signs.some((sign) => sign.kind === 'entry') ? last : undefined;
  const numbers = own ? sections.slice(0, -1) : sections;
  const draws = numbers.map((section) => drawer(section, language, date1904));
  const reach = numbers.map((section, index) => reachOf(section, index, numbers));
  const plain = (value: number): string => (value < 0 ? '-' : '') + general(value, language.decimal);

  return {
    moment: numbers[0]?.moment ?? false,
    number(value) {
      if (!numbers.length) return { text: plain(value) }; // "@": a number in a cell for words
      const at = reach.findIndex((holds) => holds.test(value));
      if (at < 0) return { text: plain(value) };
      const section = numbers[at];
      const text = draws[at](value, reach[at].negative);
      return { text: text ?? plain(value), ...(section.ink !== undefined ? { ink: section.ink } : {}) };
    },
    words(text) {
      if (!own) return { text };
      const drawn = own.signs.map((sign) => (sign.kind === 'words' ? sign.text : sign.kind === 'entry' || sign.kind === 'general' ? text : '')).join('');
      return { text: drawn, ...(own.ink !== undefined ? { ink: own.ink } : {}) };
    },
  };
}

const holds = ({ sign, than }: Condition, value: number): boolean => {
  switch (sign) {
    case '<': return value < than;
    case '<=': return value <= than;
    case '>': return value > than;
    case '>=': return value >= than;
    case '=': return value === than;
    default: return value !== than;
  }
};

/** Which numbers a section is for; `negative` when only those below zero, whose sign the section writes itself. */
function reachOf(section: Section, index: number, all: Section[]): { test: (value: number) => boolean; negative: boolean } {
  const { condition } = section;
  if (condition) return { test: (value) => holds(condition, value), negative: condition.than === 0 && (condition.sign === '<' || condition.sign === '<=') };
  const first = all[0].condition;
  if (index === 0) {
    if (all.length === 1) return { test: () => true, negative: false };
    if (all[1].condition) return { test: (value) => value > 0, negative: false };
    return { test: all.length === 2 ? (value) => value >= 0 : (value) => value > 0, negative: false };
  }
  if (index === 1 && all.length > 2) return { test: (value) => value < 0, negative: true };
  // the last one takes what is left, which is only what lies below zero when the first took the rest
  return { test: () => true, negative: index === 1 && (!first || (first.than === 0 && (first.sign === '>=' || first.sign === '>'))) };
}

type Draw = (value: number, signWritten: boolean) => string | undefined;

function drawer(section: Section, language: Language, date1904: boolean): Draw {
  if (section.moment) return (value) => drawMoment(section, value, date1904, language);
  const { signs } = section;
  const draw = signs.some((sign) => sign.kind === 'general' || sign.kind === 'entry')
    ? (size: number) => signs.map((sign) => (sign.kind === 'general' || sign.kind === 'entry' ? general(size, language.decimal) : plainSign(sign, language))).join('')
    : fractionDrawer(signs, language) ?? digitDrawer(signs, language);
  return (value, signWritten) => (value < 0 && !signWritten ? '-' : '') + draw(Math.abs(value));
}

function plainSign(sign: Sign, language: Language): string {
  switch (sign.kind) {
    case 'words': return sign.text;
    case 'percent': return '%';
    case 'point': return language.decimal;
    case 'over': return `/${sign.fixed ?? ''}`;
    case 'power': return sign.plus ? 'E+' : 'E-';
    case 'comma': return ',';
    default: return '';
  }
}

/** Digits with their thousands, decimals and power of ten. */
function digitDrawer(signs: Sign[], language: Language): (size: number) => string {
  const places = signs.flatMap((sign, index) => (sign.kind === 'digit' ? [index] : []));
  if (!places.length) return () => signs.map((sign) => plainSign(sign, language)).join(''); // words alone: "paid"
  const powerAt = signs.findIndex((sign, index) => sign.kind === 'power' && index > places[0]);
  const partEnd = powerAt < 0 ? signs.length : powerAt;
  const pointAt = signs.findIndex((sign, index) => sign.kind === 'point' && index < partEnd);
  const wholeEnd = pointAt < 0 ? partEnd : pointAt;
  const whole = places.filter((index) => index < wholeEnd);
  const part = places.filter((index) => index > wholeEnd && index < partEnd);
  const power = powerAt < 0 ? [] : places.filter((index) => index > powerAt);
  const forced = part.findLastIndex((index) => (signs[index] as { mark: string }).mark === '0');
  let grouped = false;
  let thousands = 0;
  const working = new Set<number>(); // the commas that mean something and are not drawn as such
  signs.forEach((sign, index) => {
    if (sign.kind !== 'comma' || index > partEnd) return;
    let before = index - 1;
    while (signs[before]?.kind === 'comma') before--;
    if (signs[before]?.kind !== 'digit' && !(before === pointAt && whole.length)) return;
    working.add(index);
    if ((index < wholeEnd ? whole : part).some((place) => place > index)) grouped ||= index < wholeEnd;
    else thousands++;
  });
  const shift = 2 * signs.filter((sign) => sign.kind === 'percent').length - 3 * thousands;

  return (size) => {
    let number = shifted(decimalOf(size), shift);
    let exponent = 0;
    if (powerAt >= 0) {
      const step = Math.max(1, whole.length);
      const fit = (point: number) => Math.floor((point - 1) / step) * step;
      exponent = number.digits ? fit(number.point) : 0;
      const tried = rounded(shifted(number, -exponent), part.length).whole;
      if (tried.length > step) exponent += step; // 9.99 rounded up to 10
      number = shifted(number, -exponent);
    }
    const digits = rounded(number, part.length);
    const out = signs.map((sign, index) => (sign.kind === 'digit' || working.has(index) ? '' : index === powerAt ? '' : plainSign(sign, language)));
    fill(out, signs, whole, digits.whole, grouped ? language.group : '');
    if (!whole.length && digits.whole && pointAt >= 0) out[pointAt] = digits.whole + out[pointAt];
    const end = digits.part.replace(/0+$/, '').length;
    part.forEach((index, place) => {
      out[index] = place < end || place <= forced ? digits.part[place] : (signs[index] as { mark: string }).mark === '?' ? BLANK : '';
    });
    if (powerAt >= 0) {
      out[powerAt] = `E${exponent < 0 ? '-' : (signs[powerAt] as { plus: boolean }).plus ? '+' : ''}`;
      fill(out, signs, power, exponent ? String(Math.abs(exponent)) : '', '');
    }
    return out.join('');
  };
}

/** Puts `digits` into their places from the right; what is left over stands in front of the first. */
function fill(out: string[], signs: Sign[], places: number[], digits: string, group: string): void {
  let left = digits.length;
  let put = 0;
  for (let place = places.length - 1; place >= 0; place--) {
    const { mark } = signs[places[place]] as { mark: string };
    let text = '';
    do {
      const digit = left > 0 ? digits[--left] : mark === '0' ? '0' : mark === '?' ? BLANK : '';
      if (!digit) break;
      text = digit + (group && put > 0 && put % 3 === 0 && digit !== BLANK ? group : '') + text;
      put++;
    } while (place === 0 && left > 0);
    out[places[place]] = text;
  }
}

/** 2 1/4 for "# ?/?"; undefined when the format holds no fraction. */
function fractionDrawer(signs: Sign[], language: Language): ((size: number) => string) | undefined {
  const over = signs.findIndex((sign) => sign.kind === 'over');
  if (over < 1 || signs[over - 1].kind !== 'digit') return undefined;
  const { fixed } = signs[over] as { fixed?: number };
  let from = over;
  while (signs[from - 1]?.kind === 'digit') from--;
  let to = over + 1;
  while (signs[to]?.kind === 'digit') to++;
  if (!fixed && to === over + 1) return undefined;
  const whole = signs.flatMap((sign, index) => (sign.kind === 'digit' && index < from ? [index] : []));
  const width = Math.max(over - from, fixed ? String(fixed).length : to - over - 1);

  return (size) => {
    const value = Number(size.toPrecision(15));
    let units = whole.length ? Math.floor(value) : 0;
    let [above, below] = fixed ? [Math.round((value - units) * fixed), fixed] : nearest(value - units, 10 ** Math.min(3, to - over - 1) - 1);
    if (whole.length && above >= below) { units++; above = 0; }
    const out = signs.map((sign, index) => (sign.kind === 'digit' || index === over ? '' : plainSign(sign, language)));
    fill(out, signs, whole, units ? String(units) : above ? '' : '0', '');
    // with nothing left over only the place of the fraction stays, so whole numbers stand under each other
    out[over] = above || !whole.length ? `${String(above).padStart(width, BLANK)}/${String(below).padEnd(width, BLANK)}` : BLANK.repeat(2 * width + 1);
    return out.join('');
  };
}

/** The fraction nearest to `value` whose lower number is at most `most`. */
function nearest(value: number, most: number): [number, number] {
  let best: [number, number] = [Math.round(value), 1];
  let miss = Math.abs(value - best[0]);
  for (let below = 2; below <= most && miss > 1e-12; below++) {
    const above = Math.round(value * below);
    const off = Math.abs(value - above / below);
    if (off < miss - 1e-12) { best = [above, below]; miss = off; }
  }
  return best;
}
