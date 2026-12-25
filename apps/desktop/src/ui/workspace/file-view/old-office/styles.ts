// The style sheet of an old Word file. A style can hide its letters, set them in a font of signs or put its paragraphs in a list, and
// nothing at the letters themselves says so. Paragraphs have a style, and letters may have one of their own on top.
// Owns: reading the sheet, what a style has from those it is based on, and letters together with their styles. Never: how a style looks.

import { CannotShow } from '../view-file.ts';
import { part, u16, type Bytes } from './binary.ts';
import { entries, type Far } from './entries.ts';
import { lettersOf, listedOf, type Letters, type Listed } from './letters.ts';

const OF_PARAGRAPHS = 1;
const OF_LETTERS = 2;

/** `hide`: for a style of paragraphs 0 or 1; for one of letters as it stands in the file, because it asks the paragraph's style. */
export interface Style extends Pick<Letters, 'hide' | 'plain' | 'other'> { kind: number; listed: Listed }
/** Styles by their place. `torn`: the sheet is damaged, and there are none. */
export interface Styles { all: (Style | undefined)[]; torn: boolean }

/** More styles on top of each other than Word allows. */
const DEEP = 20;

/** A switch that can also mean "as below" (0x80) or "other than below" (0x81). */
const on = (value: number, below: boolean): boolean => (value & 0x80 ? below !== !!(value & 1) : !!(value & 1));

export function stylesOf(sheet: Bytes, data: Bytes | undefined): Styles {
  try {
    return { all: read(sheet, { data, left: 1_000_000 }), torn: false };
  } catch (why) {
    if (why instanceof CannotShow) return { all: [], torn: true };
    throw why;
  }
}

function read(sheet: Bytes, far: Far): Styles['all'] {
  if (!sheet.length) return [];
  const own: { kind: number; base: number; listed: Listed; letters: Letters }[] = [];
  const count = u16(sheet, 2);
  const head = u16(sheet, 4); // so many bytes of a style stand before its name
  for (let i = 0, p = 2 + u16(sheet, 0); i < count && p + 2 <= sheet.length; i++) {
    const size = u16(sheet, p);
    const style = part(sheet, p + 2, size);
    p += 2 + size + (size & 1);
    const kind = size ? style[2] & 15 : 0;
    if (kind !== OF_PARAGRAPHS && kind !== OF_LETTERS) continue; // an empty place, or a style of tables or lists
    let at = head + 4 + 2 * u16(style, head);
    // a list for each: first what it says about paragraphs, behind the style's own place, then what it says about letters
    const next = (before: number) => {
      if (at + 2 > style.length) return [];
      const length = u16(style, at);
      const list = length > before ? part(style, at + 2 + before, length - before) : style.subarray(0, 0);
      at += 2 + length + (length & 1);
      return entries(list, far).found;
    };
    const listed = kind === OF_PARAGRAPHS ? listedOf(next(2)) : {};
    own[i] = { kind, base: u16(style, 2) >> 4, listed, letters: lettersOf(next(0)) };
  }
  return Array.from(own, (one, i) => {
    if (!one) return undefined;
    const chain = [];
    for (let at = i; own[at]?.kind === one.kind && chain.length < DEEP; at = own[at].base) chain.push(own[at]);
    const says: Style = { kind: one.kind, listed: {} };
    for (const { listed, letters: { hide, plain, other } } of chain.reverse()) {
      Object.assign(says.listed, listed);
      says.plain = plain ?? says.plain;
      says.other = other ?? says.other;
      if (hide !== undefined) says.hide = one.kind === OF_PARAGRAPHS ? Number(on(hide, !!says.hide)) : hide;
    }
    return says;
  });
}

/** Letters as they stand in a paragraph of that style: what they say goes before their own style, and that before the paragraph's. */
export function styled(letters: Letters, para: number, { all }: Styles): Letters {
  const below = all[para]?.kind === OF_PARAGRAPHS ? all[para] : undefined;
  const own = letters.style !== undefined && all[letters.style]?.kind === OF_LETTERS ? all[letters.style] : undefined;
  const asStyled = on(own?.hide ?? 0x80, !!below?.hide);
  return {
    ...letters,
    hidden: !!letters.deleted || on(letters.hide ?? 0x80, asStyled),
    plain: letters.plain ?? own?.plain ?? below?.plain,
    other: letters.other ?? own?.other ?? below?.other,
  };
}
