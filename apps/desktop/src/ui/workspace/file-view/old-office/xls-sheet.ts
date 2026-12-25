// The grid saved with an old workbook. A formula carries its last result; a result of words is
// the STRING record after it (there can be a shared formula definition in between).
// Owns: the rows, cells, column widths, merged areas and frozen headings of one tab.
// Never: follows external references or interprets a formula.

import { errorWord, truthWord } from '../sheet/language.ts';
import { breather, emptyTable, SHEET_LIMITS, type Cell, type Row, type Table } from '../sheet/model.ts';
import { tidy } from '../sheet/tidy.ts';
import { check, u16, u32, type Bytes } from './binary.ts';
import { double, Records, rk } from './biff.ts';
import type { Formats } from './xls.ts';

const ERRORS: Record<number, string> = { 0: '#NULL!', 7: '#DIV/0!', 15: '#VALUE!', 23: '#REF!', 29: '#NAME?', 36: '#NUM!', 42: '#N/A', 43: '#GETTING_DATA' };

export async function sheet(file: Bytes, at: number, book: Formats, skipped: boolean): Promise<Table> {
  const table = emptyTable();
  const r = new Records(file, at);
  check(r.next() === 0x809);
  const pause = breather();
  const flags = (code: number, error: boolean) => error
    ? errorWord(ERRORS[code] ?? '#ERROR!', book.language)
    : truthWord(!!code, book.language);
  const row = (n: number): Row => table.rows[n] ??= { cells: [] };
  let cells = 0;
  let letters = 0;
  let objects = skipped;
  let missing = false;
  let pending: Cell | undefined;
  let nested = 0;
  let frozen = false;
  let defaults = 0;
  let work = 0;
  let cut = false;
  function put(n: number, col: number, xf: number, value: string | number, flag = false) {
    check(col < 256);
    const look = book.style(xf);
    const cell: Cell = typeof value === 'string'
      ? { col, text: value, kind: flag ? 'flag' : 'text', look }
      : { col, kind: 'number', ...book.number(value, xf), look };
    const line = row(n);
    check(line.cells.length < 256);
    line.cells.push(cell);
    letters += cell.text.length;
    cells++;
    return cell;
  }

  for (let count = 0; ; count++) {
    if (!(count % 1024)) await pause();
    if (cells >= SHEET_LIMITS.cells || letters > 32_000_000 || work > 1_000_000) { cut = true; break; }
    const type = r.next();
    const d = r.data;
    if (type === 0x809) nested++;
    if (type === 10) {
      if (!nested) break;
      nested--;
      continue;
    }
    if (nested) continue;
    const word = (i: number) => u16(d, i);
    switch (type) {
      case 0x208: { // ROW
        const line = row(word(0));
        const bits = word(12);
        line.hidden = !!(bits & 32);
        if (bits & 64) { line.height = Math.min(600, Math.max(4, (word(6) & 32767) / 15)); line.fixed = true; }
        break;
      }
      case 0x225:
        if (word(2)) table.rowHeight = Math.min(600, Math.max(4, word(2) / 15));
        break;
      case 0x55: defaults = word(0) * 7; break;
      case 0x99: defaults = word(0) * 7 / 256; break;
      case 0x7d:
        for (let col = word(0); col <= Math.min(word(2), 255); col++) {
          work++;
          table.columns[col] = { width: Math.min(1500, Math.max(4, word(4) * 7 / 256)), hidden: !!(word(8) & 1) };
        }
        break;
      case 0x23e:
        table.grid = !!(word(0) & 2);
        frozen = !!(word(0) & 8);
        break;
      case 0x41:
        if (frozen) table.frozen = { columns: word(0), rows: word(2) };
        break;
      case 0xe5:
        for (let i = 0; i < word(0); i++) {
          if (table.merges.length >= SHEET_LIMITS.merges) { cut = true; break; }
          const p = i * 8 + 2;
          const top = word(p);
          const col = word(p + 4);
          table.merges.push({ row: top, col, rows: word(p + 2) - top + 1, cols: word(p + 6) - col + 1 });
        }
        break;
      case 0xfd: {
        const value = book.strings[u32(d, 6)];
        check(value !== undefined);
        put(word(0), word(2), word(4), value);
        break;
      }
      case 0x204: case 0xd6: put(word(0), word(2), word(4), r.text(6, book.old)); break;
      case 0x203: put(word(0), word(2), word(4), double(d, 6)); break;
      case 0x205: put(word(0), word(2), word(4), flags(d[6], !!d[7]), true); break;
      case 0x27e: put(word(0), word(2), word(4), rk(u32(d, 6))); break;
      case 0xbd: {
        const last = word(d.length - 2);
        check(last < 256 && d.length === 6 + 6 * (last - word(2) + 1));
        for (let p = 4, col = word(2); col <= last; col++, p += 6) put(word(0), col, word(p), rk(u32(d, p + 2)));
        break;
      }
      case 6: {
        if (pending) missing = true;
        pending = undefined;
        if (word(12) !== 65535) put(word(0), word(2), word(4), double(d, 6));
        else if (d[6] === 0) pending = put(word(0), word(2), word(4), '…');
        else if (d[6] === 1 || d[6] === 2) put(word(0), word(2), word(4), flags(d[8], d[6] === 2), true);
        break;
      }
      case 0x207:
        if (pending) {
          pending.text = r.text(0, book.old);
          letters += pending.text.length;
          pending = undefined;
        }
        break;
      case 0xec: case 0x5d: objects = true; break;
    }
  }
  if (defaults > 0) for (let i = 0; i < 256; i++) table.columns[i] ??= { width: Math.max(4, Math.min(1500, defaults)) };
  if (cut) table.notes.push('This sheet is very large. Only part of it is shown.');
  if (objects) table.notes.push('Drawings and charts are not shown.');
  if (pending || missing) table.notes.push('Some formulas have no saved result.');
  return tidy(table);
}
