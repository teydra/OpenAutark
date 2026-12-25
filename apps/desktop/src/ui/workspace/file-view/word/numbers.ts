// How a list writes its number: 4 as "4", "04", "iv", "IV", "d", "D". A file counts, this turns the count into what stands there.
// Owns: that. Never: counts, or knows a file format's list tables.

export type NumberStyle = 'decimal' | 'zero' | 'roman' | 'ROMAN' | 'letter' | 'LETTER' | 'circle' | 'dash' | 'russian' | 'RUSSIAN' | 'greek' | 'signs' | 'none';

const ROMAN: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
const LATIN = 'abcdefghijklmnopqrstuvwxyz';
const CYRILLIC = 'абвгдежзиклмнопрстуфхцчшщэюя';
const GREEK = 'αβγδεζηθικλμνξοπρστυφχψω';
const SIGNS = '*†‡§';

function roman(n: number): string {
  if (n < 1 || n > 4999) return String(n);
  let left = n;
  let out = '';
  for (const [value, letters] of ROMAN) while (left >= value) { out += letters; left -= value; }
  return out;
}

/** a … z, then aa, bb, cc: the letter is repeated, as word processors do it. */
function letter(n: number, alphabet: string): string {
  if (n < 1 || n > alphabet.length * 20) return String(n);
  return alphabet[(n - 1) % alphabet.length].repeat(Math.ceil(n / alphabet.length));
}

export function formatNumber(n: number, style: NumberStyle): string {
  switch (style) {
    case 'zero': return n >= 0 && n < 10 ? `0${n}` : String(n);
    case 'roman': return roman(n);
    case 'ROMAN': return roman(n).toUpperCase();
    case 'letter': return letter(n, LATIN);
    case 'LETTER': return letter(n, LATIN).toUpperCase();
    case 'russian': return letter(n, CYRILLIC);
    case 'RUSSIAN': return letter(n, CYRILLIC).toUpperCase();
    case 'greek': return letter(n, GREEK);
    case 'signs': return letter(n, SIGNS);
    case 'circle': return n >= 1 && n <= 20 ? String.fromCharCode(0x245f + n) : String(n);
    case 'dash': return `- ${n} -`;
    case 'none': return '';
    case 'decimal': return String(n);
  }
}
