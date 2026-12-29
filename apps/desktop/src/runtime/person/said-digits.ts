// The digits of a new device (four, two of an older version) and the number of a My ID in what a person wrote or said, in German and English: "47",
// "4 and 7", "siebenundvierzig", "forty-seven", "4 7" (My ID, 24.12.2026). They stand alone: a time (14:47), a price (3,47),
// a part of a longer number or a word with digits is something else.
// Owns: this reading. Never: whose line it is (said.ts).

import { foldText } from '../../shared/text/normalize.ts';

/** Folded words; a digit's place is its value. */
const UNITS = ['null|zero|oh', 'eins|one', 'zwei|zwo|two', 'drei|three', 'vier|four', 'funf|fuenf|five', 'sechs|six', 'sieben|seven', 'acht|eight', 'neun|nine'];
const TEENS = ['zehn|ten', 'elf|eleven', 'zwolf|zwoelf|twelve', 'dreizehn|thirteen', 'vierzehn|fourteen', 'funfzehn|fuenfzehn|fifteen', 'sechzehn|sixteen', 'siebzehn|seventeen', 'achtzehn|eighteen', 'neunzehn|nineteen'];
const TENS = ['', '', 'zwanzig|twenty', 'dreissig|thirty', 'vierzig|forty|fourty', 'funfzig|fuenfzig|fifty', 'sechzig|sixty', 'siebzig|seventy', 'achtzig|eighty', 'neunzig|ninety'];

const DIGITS = new Map<string, string>();
const put = (words: string, digits: string) => { for (const word of words.split('|')) if (word) DIGITS.set(word, digits); };
UNITS.forEach((words, unit) => put(words, String(unit)));
TEENS.forEach((words, unit) => put(words, `1${unit}`));
TENS.forEach((words, ten) => put(words, `${ten}0`));

const any = (lists: readonly string[]) => lists.filter(Boolean).join('|');
const alone = (body: string) => new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, 'gu');
/** "siebenundvierzig", "sieben und vierzig"; "ein" stands only in front of "und". */
const GERMAN = alone(`(ein|${any(UNITS.slice(1))}) ?und ?(${any(TENS)})`);
const ENGLISH = alone(`(${any(TENS)})[ -]?(${any(UNITS.slice(1))})`);
const WORD = alone(`(${[...DIGITS.keys()].join('|')})`);
const digit = (word: string): string => (word === 'ein' ? '1' : DIGITS.get(word)!);

/** The line folded, its number words as digits. */
const plain = (text: string): string => foldText(text)
  .replace(GERMAN, (_all, unit: string, ten: string) => `${digit(ten)[0]}${digit(unit)}`)
  .replace(ENGLISH, (_all, ten: string, unit: string) => `${digit(ten)[0]}${digit(unit)}`)
  .replace(WORD, (word) => digit(word));

/** Nothing of a longer number, a time, a price, a date or a word stands beside it. */
const BEFORE = "(?<![\\p{L}\\p{N}+#%_]|[$€£][ \\t]?|\\p{N}[:.,/'’]|\\p{N}[ \\t]?[-–][ \\t]?|\\p{N}[ \\t]{1,3})";
const AFTER = "(?![\\p{L}\\p{N}_]|[ \\t]?[%€$£°]|[:.,/'’]\\p{N}|[ \\t]?[-–][ \\t]?\\p{N}|[ \\t]{1,3}\\p{N})";
const TWO = new RegExp(`${BEFORE}([0-9]{2})${AFTER}`, 'gu');
/** Two single ones: "4 7", "4-7", "4, 7", "4 and 7". */
const APART = new RegExp(`${BEFORE}(?<!\\p{N},[ \\t])([0-9])(?:[ \\t]{1,3}|[ \\t]?[-–][ \\t]?|,[ \\t]|,?[ \\t](?:and|und|&)[ \\t])([0-9])${AFTER}(?!,[ \\t]\\p{N})`, 'gu');
const NEXT = '(?:[ \\t]{1,3}|[ \\t]?[-–][ \\t]?|,[ \\t]|,?[ \\t](?:and|und|&)[ \\t])';
/** Four in one, as two pairs ("47 11", "oh seven nineteen") or one by one. Two pairs with a dash are a date. */
const FOUR = new RegExp(`${BEFORE}(?<!\\p{N},[ \\t])([0-9]{4}|[0-9]{2}(?:[ \\t]{1,3}|,?[ \\t](?:and|und|&)[ \\t]|,[ \\t])[0-9]{2}|[0-9]${NEXT}[0-9][ \\t]{1,3}[0-9]{2}|[0-9](?:${NEXT}[0-9]){3})${AFTER}(?!,[ \\t]\\p{N})`, 'gu');
const NINE = new RegExp(`${BEFORE}([0-9](?:[ \\t]?[-–]?[ \\t]?[0-9]){8})${AFTER}`, 'gu');

export function saysDigits(text: string, digits: string): boolean {
  const line = plain(text);
  if (digits.length === 4) return [...line.matchAll(FOUR)].some(([, four]) => four!.replace(/[^0-9]/g, '') === digits);
  return [...line.matchAll(TWO)].some(([, two]) => two === digits) || [...line.matchAll(APART)].some(([, one, two]) => `${one}${two}` === digits);
}

/** Nine digits, in groups or one after the other. */
export function saysNumber(text: string, number: string): boolean {
  return [...plain(text).matchAll(NINE)].some(([, nine]) => nine!.replace(/[^0-9]/g, '') === number);
}
