// Word may save an edit by appending letters out of order. The piece table, not a scan of the file,
// gives the current text. The formatting pages use byte addresses, so translate them before joining.
// Owns: CLX, direct character formatting, and what the paragraph pages say: style, list, tables, the shape of a row.
// Never: treats an old or deleted piece as part of the text.

import type { Look } from '../word/model.ts';
import { ansi, check, i16, large, part, u16, u32, wide, type Bytes } from './binary.ts';
import { entries, type Entries, type Far } from './entries.ts';
import { shapeOf, type Shape } from './rows.ts';

export interface Letters {
  look: Look;
  hidden?: boolean;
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

export interface Para {
  /** Place in the style sheet; 1 to 9 are the headings. */
  style: number;
  listed: Listed;
  /** In how many tables it stands; 0 also when the file does not say. */
  depth: number;
  /** Its mark ends a cell of a table inside a table. */
  cell?: boolean;
  /** Its mark ends a row, which stands like this. */
  row?: boolean;
  shape?: Shape | null;
}

export interface Range { end: number; letters: Letters; para: Para }
interface Stretch<T> { end: number; says: T }

const PLAIN: Letters = { look: {} };
const LOOSE: Para = { style: 0, listed: {}, depth: 0 };

export function field(main: Bytes, table: Bytes, index: number): Bytes {
  const pos = 154 + 8 * index;
  const length = u32(main, pos + 4);
  return length ? part(table, u32(main, pos), length) : table.subarray(0, 0);
}

export function lettersOf(list: Entries['found']): Letters {
  const look: Look = {};
  const says: Letters = { look };
  for (const [code, value] of list) {
    switch (code) {
      case 0x0800: case 0x083c: if ((value[0] & 127) === 1) says.hidden = true; break; // 0x81: other than its style, which shows its letters
      case 0x0835: look.bold = !!(value[0] & 1); break;
      case 0x0836: look.italic = !!(value[0] & 1); break;
      case 0x0837: look.strike = !!(value[0] & 1); break;
      case 0x0855: says.special = !!(value[0] & 1); break;
      case 0x2a3e: look.underline = !!value[0]; break;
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

function paraAt(page: Bytes, at: number, far: Far): Para {
  const small = page[at];
  const from = small ? at + 1 : at + 2;
  const size = small ? small * 2 - 1 : page[at + 1] * 2;
  if (size < 2 || from + size > 511) return LOOSE;
  let inside = false;
  const list = entries(page.subarray(from + 2, from + size), far);
  const says: Para = { style: u16(page, from), listed: listedOf(list.found), depth: 0 };
  for (const [code, value] of list.found) {
    switch (code) {
      case 0x2416: inside = !!value[0]; break;
      case 0x6649: says.depth = u32(value, 0); break;
      case 0x664a: says.depth += u32(value, 0) | 0; break;
      case 0x244b: says.cell = !!value[0]; break;
      case 0x2417: case 0x244c: says.row ||= !!value[0]; break;
    }
  }
  says.depth = Math.max(says.depth, inside || says.row ? 1 : 0);
  if (says.row || list.torn) says.shape = shapeOf(list, far);
  return says;
}

/** Both kinds of formatting page look alike. `width`: bytes per stretch behind the addresses. */
function pages<T>(main: Bytes, positions: Bytes, width: number, none: T, read: (page: Bytes, at: number) => T): Stretch<T>[] {
  const count = (positions.length - 4) / 8;
  const ranges: Stretch<T>[] = [];
  if (!Number.isInteger(count)) return ranges;
  if (count > 40_000) large();
  let end = 0;
  for (let i = 0; i < count; i++) {
    const start = (u32(positions, 4 * (count + 1 + i)) & 0x3fffff) * 512;
    if (start + 512 > main.length) continue;
    const page = main.subarray(start, start + 512);
    const n = page[511];
    if ((4 + width) * n + 4 > 511) continue;
    for (let j = 0; j < n; j++) {
      const from = u32(page, j * 4);
      const to = u32(page, (j + 1) * 4);
      if (from < end || to <= from) continue;
      if (from > end) ranges.push({ end: from, says: none });
      end = to;
      const offset = page[4 * (n + 1) + j * width] * 2;
      ranges.push({ end, says: offset ? read(page, offset) : none });
      if (ranges.length > 300_000) large();
    }
  }
  return ranges;
}

/** First run which extends beyond a file position. Pieces can come in any order. */
function find(ranges: { end: number }[], at: number): number {
  let lo = 0;
  let hi = ranges.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ranges[mid].end <= at) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** `data`: the Data stream, where the file has one. */
export function pieces(main: Bytes, table: Bytes, data: Bytes | undefined, length: number) {
  const clx = field(main, table, 33);
  let p = 0;
  while (clx[p] === 1) p += 3 + u16(clx, p + 1);
  check(clx[p] === 2);
  const list = part(clx, p + 5, u32(clx, p + 1));
  const count = (list.length - 4) / 12;
  check(Number.isInteger(count) && count > 0 && u32(list, 0) === 0);
  if (count > 200_000 || length > 8_000_000) large();
  const far: Far = { data, left: 4_000_000 };
  const chars = pages(main, field(main, table, 12), 1, PLAIN, (page, at) => lettersOf(entries(page.subarray(at + 1, Math.min(511, at + 1 + page[at])), far).found));
  const paras = pages(main, field(main, table, 13), 13, LOOSE, (page, at) => paraAt(page, at, far));
  const parts: string[] = [];
  const ranges: Range[] = [];
  for (let i = 0; i < count; i++) {
    const first = u32(list, i * 4);
    const next = u32(list, (i + 1) * 4);
    check(next >= first);
    if (first >= length) break;
    const packed = u32(list, 4 * (count + 1) + 8 * i + 2);
    const step = packed & 0x40000000 ? 1 : 2;
    const start = (packed & 0x3fffffff) / (step === 1 ? 2 : 1);
    check(Number.isInteger(start));
    const last = Math.min(length, next);
    const letters = part(main, start, (last - first) * step);
    parts.push(step === 1 ? ansi(letters) : wide(letters));
    let c = find(chars, start);
    let b = find(paras, start);
    for (let cp = first; cp < last;) {
      const stop = Math.min(chars[c]?.end ?? Infinity, paras[b]?.end ?? Infinity);
      const end = Math.min(last, first + Math.ceil((stop - start) / step));
      if (end > cp) ranges.push({ end, letters: chars[c]?.says ?? PLAIN, para: paras[b]?.says ?? LOOSE });
      if (chars[c]?.end === stop) c++;
      if (paras[b]?.end === stop) b++;
      if (ranges.length > 400_000) large();
      cp = end;
    }
  }
  const text = parts.join('');
  check(text.length === length);
  return { text, ranges, far };
}
