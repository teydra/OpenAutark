// A table written as plain text (24.12.2026): .csv and .tsv, as banks, shops and address books hand them out. Nobody says in such
// a file what separates its fields, so the first records decide: the sign that cuts them into equally many. Every value stays
// exactly as it stands - 007 is an article's number, +43 660 a phone's, and 1.000,50 is money only to the one who wrote it.
// Owns: the separator, quoted fields, the rows. Never: turns a value into a number or a date.

import { CannotShow, textOf } from '../view-file.ts';
import { breather, cutNote, emptyTable, SHEET_LIMITS, wideNote, type Cell, type Row, type Table, type Workbook } from './model.ts';

/** So much of a file is read; more would only fill the phone's memory. */
const BYTES_MAX = 48 * 1024 * 1024;
const SAMPLE = 200;
// of two signs that fit equally well the first is meant: a comma also stands inside numbers and sentences
const SIGNS = ['\t', ';', '|', ','];

/** The records of `text` cut at `sign`; a quoted field may hold the sign, line breaks and doubled quotes. */
function* records(text: string, sign: string): Generator<string[]> {
  let at = 0;
  let fields: string[] = [];

  while (at <= text.length) {
    let field = '';
    if (text[at] === '"') {
      let from = at + 1;
      let end = text.indexOf('"', from);
      let quoted = '';
      while (end >= 0 && text[end + 1] === '"') { quoted += text.slice(from, end + 1); from = end + 2; end = text.indexOf('"', from); }
      // The end of a cut file closes the last quoted field. A line break inside is still part of the text.
      field = quoted + text.slice(from, end < 0 ? text.length : end);
      at = end < 0 ? text.length : end + 1;
    }
    let stop = at;
    while (stop < text.length) {
      const code = text.charCodeAt(stop);
      if (code === 10 || code === 13 || text[stop] === sign) break;
      stop++;
    }
    if (fields.length <= SHEET_LIMITS.columns) fields.push(field + text.slice(at, stop)); // one past the end for the notice
    if (stop < text.length && text[stop] === sign) { at = stop + 1; continue; }
    yield fields;
    fields = [];
    if (stop >= text.length) return;
    at = stop + (text[stop] === '\r' && text[stop + 1] === '\n' ? 2 : 1);
    if (at >= text.length) return; // the last line's own end starts no new one
  }
}

/** What separates the fields: the sign that cuts most of the first records into the same number of them. */
export function separatorOf(text: string): string {
  let best = '';
  let bestShare = 0;
  for (const sign of SIGNS) {
    const counts = new Map<number, number>();
    let seen = 0;
    for (const fields of records(text, sign)) {
      if (fields.length === 1 && !fields[0].trim()) continue;
      counts.set(fields.length, (counts.get(fields.length) ?? 0) + 1);
      if (++seen >= SAMPLE) break;
    }
    const [usual, times] = [...counts].filter(([length]) => length > 1).sort((one, other) => other[1] - one[1])[0] ?? [1, 0];
    // the header and a title above it may differ, so the share counts, and a clearly better one is needed to beat an earlier sign
    const share = usual > 1 ? times / seen : 0;
    if (share > bestShare + 0.15) { best = sign; bestShare = share; }
  }
  return best;
}

/** A number as a person writes one, with its sign, its marks and a currency: it stands right. Never 007 or +43 660. */
const NUMBER = /^[-−]?(?:[€$£]\s?)?(?:0|[1-9]\d{0,17}|[1-9]\d{0,2}(?:[.,'’\u00a0\u202f ]\d{3}){1,6})(?:[.,]\d{1,12})?-?\s?(?:%|€|\$|£|EUR|USD|CHF|GBP)?$/;

export async function readCsv(bytes: Uint8Array<ArrayBuffer>): Promise<Workbook> {
  const whole = bytes.length <= BYTES_MAX;
  const text = textOf(whole ? bytes : bytes.subarray(0, BYTES_MAX), !whole);
  if (text === null) throw new CannotShow('It is not a table.');
  const table = await tableOf(text);
  if (!whole) table.notes = ['This file is very long. Only its start is shown here.'];
  return { sheets: [{ name: 'Sheet 1', table: () => Promise.resolve(table) }], active: 0 };
}

async function tableOf(full: string): Promise<Table> {
  const table = emptyTable();
  const told = /^sep=(.)\r?\n/i.exec(full); // Excel's own first line; it is no part of the table
  const text = told ? full.slice(told[0].length) : full;
  const sign = told?.[1] ?? separatorOf(text);
  const breathe = breather();
  const wrap = { wrap: true };
  let cells = 0;
  for (const fields of records(text, sign)) {
    if ((table.rows.length & 255) === 0) await breathe();
    if (table.rows.length >= SHEET_LIMITS.rows || cells >= SHEET_LIMITS.cells) { table.notes.push(cutNote(table.rows.length)); break; }
    const row: Row = { cells: [] };
    if (fields.length > SHEET_LIMITS.columns && !table.notes.includes(wideNote)) table.notes.push(wideNote);
    for (let col = 0; col < Math.min(fields.length, SHEET_LIMITS.columns); col++) {
      const value = fields[col];
      if (!value) continue;
      const cell: Cell = { col, text: value.includes('\r') ? value.replace(/\r\n?/g, '\n') : value, kind: value.length < 40 && NUMBER.test(value.trim()) ? 'number' : 'text' };
      if (cell.text.includes('\n')) cell.look = wrap;
      row.cells.push(cell);
      cells++;
      if (col >= table.width) table.width = col + 1;
    }
    table.rows.push(row.cells.length ? row : undefined);
  }
  while (table.rows.length && !table.rows[table.rows.length - 1]) table.rows.pop();
  return table;
}
