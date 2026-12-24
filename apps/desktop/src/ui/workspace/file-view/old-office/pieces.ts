// Word may save an edit by appending letters out of order. The piece table, not a scan of the file,
// gives the current text. The formatting pages use byte addresses, so translate them before joining.
// Owns: CLX, direct character formatting and built-in heading levels from the paragraph pages.
// Never: treats an old or deleted piece as part of the text.

import type { Look } from '../word/model.ts';
import { ansi, check, large, part, u16, u32, wide, type Bytes } from './binary.ts';

export interface Range { end: number; look: Look; level?: number; hidden?: boolean; rowEnd?: boolean }

export function field(main: Bytes, table: Bytes, index: number): Bytes {
  const pos = 154 + 8 * index;
  const length = u32(main, pos + 4);
  return length ? part(table, u32(main, pos), length) : table.subarray(0, 0);
}

/** Both kinds of formatting page use the same property codes. The high three bits give operand size. */
function changes(page: Bytes, offset: number, paragraph: boolean, end: number): Range {
  const look: Look = {};
  const range: Range = { end, look };
  if (!offset) return range;
  let p = offset;
  let size = page[p++];
  if (paragraph) {
    size = size ? size * 2 - 1 : page[p++] * 2;
    if (p + size > 511 || size < 2) return range;
    const style = u16(page, p);
    if (style > 0 && style < 10) range.level = style;
    p += 2;
    size -= 2;
  }
  const stop = Math.min(511, p + size);
  while (p + 2 < stop) {
    const code = u16(page, p);
    const value = page[p + 2];
    const length = [1, 1, 2, 4, 2, 2, value + 1, 3][code >> 13];
    p += 2 + length;
    if (p > stop) break;
    switch (code) {
      case 0x2416: if (value && range.rowEnd === undefined) range.rowEnd = false; break;
      case 0x2417: range.rowEnd = !!value; break;
      case 0x0800: case 0x083c: if (value === 1) range.hidden = true; break;
      case 0x0835: look.bold = !!(value & 1); break;
      case 0x0836: look.italic = !!(value & 1); break;
      case 0x0837: look.strike = !!(value & 1); break;
      case 0x2a3e: look.underline = !!value; break;
      case 0x4a43: look.size = Math.min(96, Math.max(5, u16(page, p - 2) / 2)); break;
    }
  }
  return range;
}

function pages(main: Bytes, positions: Bytes, paragraph: boolean): Range[] {
  const count = (positions.length - 4) / 8;
  const ranges: Range[] = [];
  if (!Number.isInteger(count)) return ranges;
  if (count > 40_000) large();
  let end = 0;
  for (let i = 0; i < count; i++) {
    const start = (u32(positions, 4 * (count + 1 + i)) & 0x3fffff) * 512;
    if (start + 512 > main.length) continue;
    const page = main.subarray(start, start + 512);
    const n = page[511];
    const width = paragraph ? 13 : 1;
    if ((4 + width) * n + 4 > 511) continue;
    for (let j = 0; j < n; j++) {
      const from = u32(page, j * 4);
      const to = u32(page, (j + 1) * 4);
      if (from < end || to <= from) continue;
      if (from > end) ranges.push({ end: from, look: {} });
      end = to;
      const offset = page[4 * (n + 1) + j * width] * 2;
      ranges.push(changes(page, offset, paragraph, end));
      if (ranges.length > 300_000) large();
    }
  }
  return ranges;
}

/** First run which extends beyond a file position. Pieces can come in any order. */
function find(ranges: Range[], at: number): number {
  let lo = 0;
  let hi = ranges.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ranges[mid].end <= at) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function pieces(main: Bytes, table: Bytes, length: number) {
  const clx = field(main, table, 33);
  let p = 0;
  while (clx[p] === 1) p += 3 + u16(clx, p + 1);
  check(clx[p] === 2);
  const list = part(clx, p + 5, u32(clx, p + 1));
  const count = (list.length - 4) / 12;
  check(Number.isInteger(count) && count > 0 && u32(list, 0) === 0);
  if (count > 200_000 || length > 8_000_000) large();
  const chars = pages(main, field(main, table, 12), false);
  const paras = pages(main, field(main, table, 13), true);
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
    const data = part(main, start, (last - first) * step);
    parts.push(step === 1 ? ansi(data) : wide(data));
    let c = find(chars, start);
    let b = find(paras, start);
    for (let cp = first; cp < last;) {
      const stop = Math.min(chars[c]?.end ?? Infinity, paras[b]?.end ?? Infinity);
      const end = Math.min(last, first + Math.ceil((stop - start) / step));
      if (end > cp) ranges.push({ end, look: chars[c]?.look ?? {}, level: paras[b]?.level, hidden: chars[c]?.hidden, rowEnd: paras[b]?.rowEnd });
      if (chars[c]?.end === stop) c++;
      if (paras[b]?.end === stop) b++;
      if (ranges.length > 400_000) large();
      cp = end;
    }
  }
  const text = parts.join('');
  check(text.length === length);
  return { text, ranges };
}
