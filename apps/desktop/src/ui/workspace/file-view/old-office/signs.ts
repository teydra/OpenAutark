// Not every sign of an old Word file stands in its text. A symbol put in by hand is a "(" with a font and a code beside it, and a box
// or a choice of a form is a field whose state stands in the Data stream. Read as text, a ticked and an empty box look the same.
// Owns: the names of the fonts, letters typed in a symbol font, those symbols, and what a box or a choice of a form is set to.
// Never: guesses. What cannot be read comes back as undefined, and the page then says so.

import { CannotShow } from '../view-file.ts';
import { signIn } from '../word/symbols.ts';
import { ansi, check, part, u16, u32, wide, type Bytes } from './binary.ts';

/** What a font draws, by the code of the letter. Null: not known here. */
type Shown = readonly (string | null | undefined)[];
/** `signs`: a font of signs, not of letters. `draws`: known by its name for drawing a tick or a corner where the file says "a".
 *  `shows`: there only when it is known which one. */
export interface Font { signs: boolean; draws: boolean; shows?: Shown }

/** Fonts that draw such signs, although it is not known here which. */
const STRANGE = /^(?:marlett|mt extra|monotype sorts|(?:itc )?zapf ?dingbats|bookshelf symbol)/;
/** Worked out once for each of the few fonts that are known, whatever the document. */
const SHOWN = new Map<string, Shown>();

function fontOf(name: string, signs: boolean): Font {
  let shows = SHOWN.get(name);
  if (!shows && signIn(name, 0x21) !== undefined) SHOWN.set(name, shows = Array.from({ length: 256 }, (_, code) => signIn(name, code)));
  return { signs, draws: signIn(name, 0x20) !== undefined || STRANGE.test(name), shows };
}

/** The document's fonts; a letter names one by its place in this list. A damaged list ends early. */
export function fontsOf(list: Bytes): Font[] {
  const fonts: Font[] = [];
  const count = list.length > 4 ? u16(list, 0) : 0;
  for (let i = 0, p = 4; i < count && p < list.length; i++) {
    const end = p + 1 + list[p];
    if (end > list.length) break;
    fonts.push(fontOf(wide(list.subarray(p + 40, end)).split('\0')[0].trim().toLowerCase(), list[p + 4] === 2));
    p = end;
  }
  return fonts;
}

/** A letter that has no meaning of its own, only a place in some symbol font. */
const PRIVATE = /[\uf000-\uf0ff]/;
/** Of these letters one is known without its font: Word's usual bullet. */
const unnamed = (text: string): string => text.replace(/\uf0b7/g, '•');

/** What that font draws for a code, which may stand in the private letters. Undefined: nothing is known about it. */
function signOf(font: Font, code: number): string | null | undefined {
  const place = code < 0xf000 ? code : code - 0xf000;
  return place === 0x20 && font.draws ? ' ' : font.shows?.[place];
}

/** The symbol of that font and code. */
export function symbolOf(value: Bytes, fonts: Font[]): string | undefined {
  const font = fonts[u16(value, 0)];
  const code = u16(value, 2);
  if (!font || code < 0x20) return undefined;
  const sign = signOf(font, code);
  if (sign !== undefined) return sign ?? undefined;
  const letter = unnamed(String.fromCharCode(code));
  return PRIVATE.test(letter) || ((font.signs || font.draws) && !font.shows) ? undefined : letter;
}

/** Bytes 0x80 to 0x9F became the letters of the western code page; a symbol font means the byte. */
const BYTES = new Map([...ansi(Uint8Array.from({ length: 32 }, (_, i) => 0x80 + i))].map((letter, i) => [letter, String.fromCharCode(0x80 + i)]));

/** Text as it reads without its fonts. Word names one font for the plain letters and one for all others. A private letter is left where
 *  its sign is not known, also where no symbol font is named: whoever asked says what the page shows there. */
export function typed(text: string, plain: Font | undefined, other: Font | undefined): string {
  const forPlain = plain?.draws ? plain : undefined;
  const forOther = other?.draws ? other : undefined;
  if (!forPlain && !forOther) return unnamed(text);
  // spaces and the counters of a list stay
  return text.replace(/[^\x00-\x20]/g, (letter) => {
    const font = letter <= '~' ? forPlain : forOther ?? (PRIVATE.test(letter) ? forPlain : undefined);
    if (!font) return letter;
    const code = (BYTES.get(letter) ?? letter).charCodeAt(0);
    return code > 0xff && !PRIVATE.test(letter) ? letter : signOf(font, code) ?? '\uf000';
  });
}

/** So many entries Word lets a choice have, and so many letters each of them. */
const CHOICES = 25;
const CHOICE = 255;

/** What a box (1) or a choice (2) of a form shows. `at`: where its data stand in the Data stream. */
export function formState(data: Bytes, at: number, kind: 1 | 2): string | undefined {
  try {
    const size = u32(data, at);
    check(u16(data, at + 4) === 0x44 && size > 0x44);
    const form = part(data, at + 0x44, size - 0x44);
    const bits = u16(form, 4);
    check(u32(form, 0) === 0xffffffff && (bits & 3) === kind);
    let p = 10;
    const skip = () => { p += 4 + 2 * u16(form, p); }; // a text: its length, its letters, a zero
    skip(); // the field's name
    const set = bits >> 2 & 31;
    const state = set === 25 ? u16(form, p) : set; // 25: nobody touched it, so it stands as the form began
    if (kind === 1) {
      check(state < 2);
      return state ? '☒' : '☐';
    }
    p += 2;
    for (let i = 0; i < 5; i++) skip(); // format, two help texts, two macros
    check(u16(form, p) === 0xffff);
    const count = u16(form, p + 2);
    if (!count) return '';
    check(state < Math.min(count, CHOICES));
    p += 6;
    for (let i = 0; i < state; i++) p += 2 + 2 * u16(form, p);
    const letters = u16(form, p);
    check(letters <= CHOICE);
    return wide(part(form, p + 2, 2 * letters));
  } catch (why) {
    if (why instanceof CannotShow) return undefined;
    throw why;
  }
}
