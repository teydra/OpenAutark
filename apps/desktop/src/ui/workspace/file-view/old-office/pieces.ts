// Word may save an edit by appending letters out of order. The piece table, not a scan of the file,
// gives the current text. The formatting pages use byte addresses, so translate them before joining.
// An edit of a whole piece, too, may stand beside it alone: "all of this is bold", "all of this is gone".
// Owns: CLX, how letters stand in the end, and what the paragraph pages say: style, list, tables, the shape of a row.
// Never: treats an old or deleted piece as part of the text.

import { ansi, check, large, part, u16, u32, wide, type Bytes } from './binary.ts';
import { entries, spend, type Entries, type Far } from './entries.ts';
import { lettersOf, listedOf, type Letters, type Listed } from './letters.ts';
import { shapeOf, type Shape } from './rows.ts';
import { styled, type Styles } from './styles.ts';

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
/** `gap`: the pages say nothing about it. */
interface Stretch<T> { end: number; says: T; gap?: boolean }

const PLAIN: Letters = { look: {} };
const LOOSE: Para = { style: 0, listed: {}, depth: 0 };

export function field(main: Bytes, table: Bytes, index: number): Bytes {
  const pos = 154 + 8 * index;
  const length = u32(main, pos + 4);
  return length ? part(table, u32(main, pos), length) : table.subarray(0, 0);
}

/** An edit laid over a whole piece. A `style` it gives a paragraph takes away the list and the indent the paragraph had; `listed` comes after it.
 *  `tables`: what it says about standing in tables, one after the other. */
interface Edit { found: Entries['found']; listed?: Listed; style?: number; tables: Entries['found'] }
const UNTOUCHED: Edit = { found: [], tables: [] };
/** An edit of one short entry names it by its place in a list of Word's own. These are the ones a page shows. */
const SHORT: Record<number, number> = { 0x0c: 0x260a, 0x18: 0x2416, 0x41: 0x0800, 0x53: 0x2a33, 0x55: 0x0835, 0x56: 0x0836, 0x57: 0x0837, 0x5c: 0x083c, 0x5e: 0x2a3e, 0x75: 0x0855 };

/** `code`: what stands beside the piece. `long`: where the longer edits begin in `clx`. */
function editOf(code: number, clx: Bytes, long: number[], far: Far): Edit {
  if (!code) return UNTOUCHED;
  let found: Entries['found'] = [];
  if (code & 1) {
    const at = long[code >> 1];
    if (at !== undefined) ({ found } = entries(part(clx, at + 3, u16(clx, at + 1)), far));
  } else {
    const entry = SHORT[code >> 1 & 127];
    if (entry) found = [[entry, Uint8Array.of(code >> 8)]];
  }
  const named = found.findLastIndex(([entry]) => entry === 0x4600);
  const listed = listedOf(found.slice(named + 1));
  const tables = found.filter(([entry]) => entry === 0x2416 || entry === 0x6649 || entry === 0x664a);
  return { found, tables, listed: Object.keys(listed).length ? listed : undefined, style: named < 0 ? undefined : u16(found[named][1], 0) };
}

/** In how many tables a paragraph stands once an edit moved it. The end of a row always stands in one. */
function moved({ depth, row }: Para, tables: Entries['found']): number {
  for (const [entry, value] of tables) {
    if (entry === 0x2416) depth = value[0] ? Math.max(1, depth) : 0;
    else depth = Math.max(0, entry === 0x6649 ? u32(value, 0) : depth + (u32(value, 0) | 0));
  }
  return Math.max(depth, row ? 1 : 0);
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
      if (from > end) ranges.push({ end: from, says: none, gap: true });
      end = to;
      const offset = page[4 * (n + 1) + j * width] * 2;
      ranges.push({ end, says: offset ? read(page, offset) : none });
      if (ranges.length > 300_000) large();
    }
  }
  return ranges;
}

/** First run which extends beyond a position. */
export function find(ranges: { end: number }[], at: number): number {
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
export function pieces(main: Bytes, table: Bytes, data: Bytes | undefined, length: number, styles: Styles) {
  const clx = field(main, table, 33);
  const long: number[] = [];
  let p = 0;
  while (clx[p] === 1) {
    if (long.length < 0x8000) long.push(p);
    p += 3 + u16(clx, p + 1);
  }
  check(clx[p] === 2);
  const list = part(clx, p + 5, u32(clx, p + 1));
  const count = (list.length - 4) / 12;
  check(Number.isInteger(count) && count > 0 && u32(list, 0) === 0);
  if (count > 200_000 || length > 8_000_000) large();
  const far: Far = { data, left: 4_000_000 };
  const chars = pages(main, field(main, table, 12), 1, PLAIN, (page, at) => lettersOf(entries(page.subarray(at + 1, Math.min(511, at + 1 + page[at])), far).found));
  const paras = pages(main, field(main, table, 13), 13, LOOSE, (page, at) => paraAt(page, at, far));
  for (const one of paras) if (one.says === LOOSE) one.says = { ...LOOSE }; // each is a paragraph of its own, also where all say nothing
  const edits = new Map<number, Edit>();
  // the last result of each serves the next stretch too: a paragraph stays one and the same, however often its letters change
  let whole: { from: Para; edit: Edit; says: Para } | undefined;
  const paraOf = (from: Para, edit: Edit): Para => {
    if (!edit.listed && edit.style === undefined && !edit.tables.length) return from;
    if (whole?.from !== from || whole.edit !== edit) {
      spend(far, edit.tables.length);
      whole = { from, edit, says: { ...from, depth: moved(from, edit.tables), style: edit.style ?? from.style, listed: { ...(edit.style === undefined && from.listed), ...edit.listed } } };
    }
    return whole.says;
  };
  let last: { from: Letters; edit: Edit; para: number; says: Letters } | undefined;
  const lettersIn = (from: Letters, edit: Edit, para: number): Letters => {
    if (last?.from !== from || last.edit !== edit || last.para !== para) {
      const { found } = edit;
      spend(far, found.length);
      last = { from, edit, para, says: styled(found.length ? lettersOf(found, from) : from, para, styles) };
    }
    return last.says;
  };
  const parts: string[] = [];
  const ranges: Range[] = [];
  // for each range the edit beside it, and whether its paragraph ends in the same piece; undefined where the pages say nothing
  const edited: Edit[] = [];
  const ends: (boolean | undefined)[] = [];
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
    const beside = u16(list, 4 * (count + 1) + 8 * i + 6);
    let edit = edits.get(beside);
    if (!edit) {
      edits.set(beside, edit = editOf(beside, clx, long, far));
      spend(far, 9 * edit.found.length); // kept until the end, and thousands of edits may name the same long list
    }
    let c = find(chars, start);
    let b = find(paras, start);
    for (let cp = first; cp < last;) {
      const stop = Math.min(chars[c]?.end ?? Infinity, paras[b]?.end ?? Infinity);
      const end = Math.min(last, first + Math.ceil((stop - start) / step));
      if (end > cp) {
        ranges.push({ end, letters: chars[c]?.says ?? PLAIN, para: paraOf(paras[b]?.says ?? LOOSE, edit) });
        edited.push(edit);
        ends.push(paras[b] && !paras[b].gap ? paras[b].end <= start + letters.length : undefined);
      }
      if (chars[c]?.end === stop) c++;
      if (paras[b]?.end === stop) b++;
      if (ranges.length > 400_000) large();
      cp = end;
    }
  }
  const text = parts.join('');
  check(text.length === length);
  // What a paragraph is stands at its last mark. Words typed into it later are stored elsewhere, beside a paragraph they do not belong to.
  let own: Para | undefined;
  for (let i = ranges.length - 1; i >= 0; i--) {
    const range = ranges[i];
    if (ends[i] !== false) own = ends[i] ? range.para : undefined;
    else if (own) range.para = own;
    range.letters = lettersIn(range.letters, edited[i], range.para.style);
  }
  return { text, ranges, far };
}
