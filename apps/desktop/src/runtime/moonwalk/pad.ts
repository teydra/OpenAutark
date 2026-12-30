// Keys typed by the signs on them: a calculator, a dial pad, an amount or a PIN, on a phone, a web page or a PC. The worker writes n "731-486=", and the
// program finds each key. Before, the worker wrote one row number per key and mixed up the two kinds of numbers: of 24 calls on a
// pretend dial pad 4 went to a wrong number, and it told the person the right one (30.12.2026).
// Owns: which key a sign means, and whether a screen shows such a pad. Never: presses (job.ts), or judges what is typed.

import type { MoonPage } from './types.ts';

/** One key to press; `long`: the sign is the key's second one, like the + on the 0 of a dial pad. */
export interface PadKey { n: number; sign: string; long?: true }

/** Signs that mean the same key. The one that is written comes first, these after it. */
const SAME = ['×xX*·', '÷/:', '−-–', '.,', ',.'];
const DIGITS = [...'0123456789'];
/** The calculator of Windows names its keys in words. */
const SPOKEN: Record<string, string> = {
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9',
  null: '0', eins: '1', zwei: '2', drei: '3', vier: '4', fünf: '5', sechs: '6', sieben: '7', acht: '8', neun: '9',
  plus: '+', minus: '−', equals: '=', gleich: '=', 'multiply by': '×', 'multiplizieren mit': '×', 'divide by': '÷', 'dividieren durch': '÷',
  'decimal separator': '.', dezimaltrennzeichen: '.',
};

/** The signs on a key: "7" and "2, ABC" have one, "× (multiply)" too, "0, +" has a second one for a long press. */
function signsOf(name: string): { first?: string; second?: string } {
  const spoken = SPOKEN[name.trim().toLowerCase()];
  if (spoken) return { first: spoken };
  const [, first, rest = ''] = /^(\S)(?:$|[\s,(](.*)$)/u.exec(name.trim()) ?? [];
  const second = /^\s*(\+)\)?$/.exec(rest)?.[1];
  return { ...(first ? { first } : {}), ...(second && first === '0' ? { second } : {}) };
}

const LETTERS = ['', '', 'abc', 'def', 'ghi', 'jkl', 'mno', 'pqrs', 'tuv', 'wxyz'];
/** How much a name looks like a key: "2", then "2, ABC", then "2 missed calls", which is none where one of the others stands. */
function rankOf(name: string): number {
  const text = name.trim().toLowerCase();
  if (text.length === 1 || SPOKEN[text]) return 0;
  const rest = text.slice(1).replace(/^[\s,(]+/u, '');
  return rest.startsWith('+') || (LETTERS[Number(text[0])] && rest.startsWith(LETTERS[Number(text[0])]!)) ? 1 : 2;
}

/** The keys with this sign; more than one only where they look alike. */
function keysOf(page: MoonPage, sign: string, which: 'first' | 'second' = 'first'): number[] {
  const all = page.order.filter((n) => page.kinds[n] === '' && !(page.state[n] ?? '').includes('off') && signsOf(page.names[n] ?? '')[which] === sign);
  if (all.length < 2) return all;
  const ranks = all.map((n) => rankOf(page.names[n] ?? ''));
  return all.filter((_, i) => ranks[i] === Math.min(...ranks));
}

/** Does the screen show a pad: every digit once, as a button? A calendar has no 0, a list of pages has not all of them. */
export const showsPad = (page: MoonPage): boolean => DIGITS.every((digit) => keysOf(page, digit).length === 1);

/** The digit on this key of a pad, or null. */
export function digitOn(page: MoonPage, n: number | undefined): string | null {
  const sign = n === undefined || page.kinds[n] !== '' ? undefined : signsOf(page.names[n] ?? '').first;
  return sign && DIGITS.includes(sign) && showsPad(page) && keysOf(page, sign)[0] === n ? sign : null;
}

/** What tells this pad from another one of the same app: the names of its digits. */
export const padNames = (page: MoonPage): string => DIGITS.map((digit) => page.names[keysOf(page, digit)[0] ?? -1] ?? '').join('|');

/** The one key for this sign, or null. */
export function keyFor(page: MoonPage, sign: string): PadKey | null {
  const likes = [sign, ...SAME.filter((group) => group.includes(sign)).flatMap((group) => [...group])];
  for (const like of likes) {
    const found = keysOf(page, like);
    if (found.length) return found.length === 1 ? { n: found[0]!, sign } : null;
  }
  const second = keysOf(page, sign, 'second');
  return second.length === 1 ? { n: second[0]!, sign, long: true } : null;
}

/** What is to be typed, sign by sign. Spaces only make it easier to read. */
export const signsIn = (text: string): string[] => [...text.replace(/\s+/gu, '')];
