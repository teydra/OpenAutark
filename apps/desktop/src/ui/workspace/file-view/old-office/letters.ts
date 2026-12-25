// What the entries of an old Word file say about letters, and about standing in a list. The same codes stand beside the text, in a
// style, on the level of a list and in an edit laid over a whole piece.
// Owns: turning such entries into Letters and Listed. Never: asks a style, or knows where in the file the entries came from.

import type { Look } from '../word/model.ts';
import { i16, u16, u32, type Bytes } from './binary.ts';
import type { Entries } from './entries.ts';

export interface Letters {
  look: Look;
  /** Whether the page leaves them out, with all that is asked for it: deleted, or hidden by themselves or by a style. */
  hidden?: boolean;
  /** Taken out in a change that was tracked. */
  deleted?: boolean;
  /** As it stands in the file: 0 or 1, or 0x80 for the same as the style and 0x81 for the opposite. */
  hide?: number;
  /** Place of their own style in the style sheet, beside that of the paragraph. */
  style?: number;
  /** These letters are marks: a "(" stands for a symbol, a "<" for the start of a content control. */
  special?: boolean;
  /** Font and code of the symbol. */
  symbol?: Bytes;
  /** Place in the list of fonts, for plain letters and for all others. */
  plain?: number;
  other?: number;
  /** Where in the Data stream the picture or the form field stands. */
  object?: number;
}

/** What a paragraph, its style or the level of a list says about standing in a list. */
export interface Listed {
  /** Place in the table of lists, from 1; 0: in none, although its style may name one. */
  list?: number;
  depth?: number;
  /** Its own indent holds, whatever the list says. */
  keeps?: boolean;
  /** In points, as in a `Paragraph`. */
  indent?: number;
  first?: number;
}

/** `under`: what was said before; the last word holds. */
export function lettersOf(list: Entries['found'], under: Letters = { look: {} }): Letters {
  let look: Look = { ...under.look };
  let says: Letters = { ...under, look };
  for (const [code, value] of list) {
    switch (code) {
      case 0x0800: says.deleted = !!(value[0] & 1); break;
      case 0x0835: look.bold = !!(value[0] & 1); break;
      case 0x0836: look.italic = !!(value[0] & 1); break;
      case 0x0837: look.strike = !!(value[0] & 1); break;
      case 0x083c: says.hide = value[0]; break;
      case 0x0855: says.special = !!(value[0] & 1); break;
      case 0x2a3e: look.underline = !!value[0]; break;
      case 0x2a33: case 0x4a30: { // plain again, or in a style of their own; what they are, and that they were taken out, stays
        const { deleted, special, symbol, object } = says;
        says = { look: look = {}, deleted, special, symbol, object, style: code === 0x4a30 ? u16(value, 0) : undefined };
        break;
      }
      case 0x4a43: look.size = Math.min(96, Math.max(5, u16(value, 0) / 2)); break;
      case 0x4a4f: says.plain = u16(value, 0); break;
      case 0x4a51: says.other = u16(value, 0); break;
      case 0x6a03: says.object = u32(value, 0); break;
      case 0x6a09: says.symbol = value; break;
    }
  }
  return says;
}

export function listedOf(list: Entries['found']): Listed {
  const says: Listed = {};
  for (const [code, value] of list) {
    switch (code) {
      case 0x260a: says.depth = value[0]; break;
      case 0x460b: {
        const at = i16(value, 0);
        says.list = at === -0x7ff ? 0 : Math.abs(at);
        says.keeps = at < 0;
        break;
      }
      case 0x840f: case 0x845e: says.indent = i16(value, 0) / 20; break;
      case 0x8411: case 0x8460: says.first = i16(value, 0) / 20; break;
    }
  }
  return says;
}
