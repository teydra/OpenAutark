// Where everything of a sheet stands (24.12.2026), worked out once so that scrolling through 100,000 rows only looks numbers up.
// A width comes from the file; a column without one gets the width its words need, and a number is never cut: half of an amount
// is a wrong amount. Letters are measured roughly, by kind, because asking the page for a million texts would freeze a phone; how
// much wider the page's own font is, it is asked once, with a few numbers (widerThan).
// Everything counts in the sheet's own pixels: the text size and the zoom multiply them later, all by the same number.
// Owns: columns' and rows' places, what covers what, how far a long text runs on. Never: draws, or touches the page.

import { breather, type Cell, type Merge, type Table } from './model.ts';

/** The height of a line of words and the room beside them in a cell (file-view-sheet.css has the same numbers). */
export const LINE = 17;
export const SIDE = 3;
export const INDENT = 9;
const COLUMN = 64;
const WISH_MAX = 240; // the widest a column gets by its words alone
const NUMBER_MAX = 320;
const ROW_MAX = 400;
const SPARE_MAX = 12; // empty columns after the last, for its long texts to run on
const TALL = 1_000; // a merged cell over more rows than that is looked for, not listed
/** Letters here are a little wider than Excel's own. */
const EASE = 1.05;

export interface Layout {
  /** The left edge of every column, and the end of the last. A hidden one has no width. */
  left: Float64Array;
  /** The upper edge of every row, and the end of the last. A hidden one has no height. */
  top: Float64Array;
  /** The rows that have a height, by their number. */
  rows: Uint32Array;
  hidden: { rows: number; columns: number };
  /** The merged cells that lie over a row. */
  mergesAt(row: number): readonly Merge[];
  /** How many times wider than assumed here this page's letters are. */
  wide: number;
}

/** How wide a text is at 13 px: digits a little too wide rather than too narrow, a long one by its longest line. */
function roughWidth(text: string): number {
  let widest = 0;
  let line = 0;
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at);
    if (code === 10) { widest = Math.max(widest, line); line = 0; }
    else if (code >= 48 && code <= 57) line += 7.8;
    else if (code >= 0xd800 && code < 0xe000) line += 8; // half of an emoji
    else if (code >= 0x2e80) line += 13.5;
    else if ('iljtfrI.,:;\'|!()[] \u00a0/-'.includes(text[at])) line += 4.6;
    else if ('mwMW@%\u2014'.includes(text[at])) line += 11.8;
    else if (code >= 65 && code <= 90) line += 8.9;
    else line += 7.3;
  }
  return Math.max(widest, line);
}

/** How many times wider the page writes numbers than assumed here, never less than once. `measure`: a text's width at 13 px. */
export const widerThan = (measure: (text: string) => number): number =>
  Math.max(1, ...['0123456789', '-22,662.65', '2026-01-28', '+43 660 1234567'].map((text) => measure(text) / roughWidth(text)));

/** The width a cell needs for its text in one line, with the room beside it. */
export function needs(cell: Cell, wide: number): number {
  const { look } = cell;
  return roughWidth(cell.text) * wide * (look?.scale ?? 1) * (look?.bold ? 1.08 : 1) + 2 * SIDE + 2 + (look?.indent ?? 0) * INDENT;
}

const over = (merge: Merge, col: number): boolean => col >= merge.col && col < merge.col + merge.cols;
/** The merged cell a place belongs to. */
export const mergeOver = (merges: readonly Merge[], col: number): Merge | undefined => (merges.length ? merges.find((merge) => over(merge, col)) : undefined);

function mergeIndex(merges: Merge[]): (row: number) => readonly Merge[] {
  const none: Merge[] = [];
  const byRow = new Map<number, Merge[]>();
  const tall = merges.filter((merge) => merge.rows > TALL);
  for (const merge of merges) {
    if (merge.rows > TALL) continue;
    for (let row = merge.row; row < merge.row + merge.rows; row++) {
      const known = byRow.get(row);
      if (known) known.push(merge);
      else byRow.set(row, [merge]);
    }
  }
  return (row) => {
    const listed = byRow.get(row) ?? none;
    const long = tall.length ? tall.filter((merge) => row >= merge.row && row < merge.row + merge.rows) : none;
    return long.length ? [...listed, ...long] : listed;
  };
}

/** `everything`: hidden rows and columns get their place too. `wide`: widerThan's answer for the page. */
export async function layoutOf(table: Table, everything = false, wide = 1): Promise<Layout> {
  const breathe = breather();
  const mergesAt = mergeIndex(table.merges);
  const count = table.width;
  const numbers = new Float64Array(count);
  const wishes = new Float64Array(count);
  for (let at = 0; at < table.rows.length; at++) {
    if ((at & 511) === 0) await breathe();
    const row = table.rows[at];
    if (!row?.cells.length) continue;
    const merges = mergesAt(at);
    const title = count > 1 && row.cells.filter((cell) => cell.text).length === 1; // a line above the table runs on over it
    for (const cell of row.cells) {
      if (!cell.text || cell.look?.turn || mergeOver(merges, cell.col)) continue;
      if (cell.kind === 'number') numbers[cell.col] = Math.max(numbers[cell.col], Math.min(NUMBER_MAX * wide, needs(cell, wide)));
      else if (at < 5_000 && !title && !table.columns[cell.col]?.width) wishes[cell.col] = Math.max(wishes[cell.col], Math.min(WISH_MAX, needs(cell, wide)));
    }
  }

  let hiddenColumns = 0;
  const widths = Array.from({ length: count }, (_, at) => {
    const column = table.columns[at];
    if (column?.hidden && ++hiddenColumns && !everything) return 0;
    return column?.width ? Math.max(column.width * EASE, numbers[at]) : Math.max(COLUMN, numbers[at], wishes[at]);
  });
  const edges = [0];
  for (const width of widths) edges.push(edges[edges.length - 1] + width);

  const top = new Float64Array(table.rows.length + 1);
  const shown: number[] = [];
  let hiddenRows = 0;
  let end = edges[count]; // how far the last texts run
  for (let at = 0; at < table.rows.length; at++) {
    if ((at & 511) === 0) await breathe();
    const row = table.rows[at];
    let height = row?.height ?? table.rowHeight;
    if (row?.hidden && ++hiddenRows && !everything) height = 0;
    else if (row) {
      const merges = row.cells.length ? mergesAt(at) : [];
      let last: Cell | undefined;
      for (const cell of row.cells) {
        if (!cell.text) continue;
        const merge = mergeOver(merges, cell.col);
        if (!merge) last = cell;
        if (row.fixed || (merge && merge.rows > 1)) continue;
        const room = edges[merge ? merge.col + merge.cols : cell.col + 1] - edges[cell.col];
        height = Math.max(height, Math.min(ROW_MAX, tallness(cell, room, wide)));
      }
      if (last && last.kind === 'text' && !last.look?.wrap && !last.look?.turn && last.look?.align !== 'right') end = Math.max(end, edges[last.col] + needs(last, wide));
    }
    top[at + 1] = top[at] + height;
    if (height > 0) shown.push(at);
  }
  for (let spare = 0; spare < SPARE_MAX && edges[edges.length - 1] < end; spare++) edges.push(edges[edges.length - 1] + COLUMN);
  return { left: Float64Array.from(edges), top, rows: Uint32Array.from(shown), hidden: { rows: hiddenRows, columns: hiddenColumns }, mergesAt, wide };
}

/** The height a cell's text needs in a column `room` wide; 0 when any row is high enough. */
function tallness(cell: Cell, room: number, wide: number): number {
  const { look } = cell;
  const scale = look?.scale ?? 1;
  if (look?.turn) return Math.min(200, needs(cell, wide));
  if (!look?.wrap) return scale > 1 ? LINE * scale + 2 : 0;
  const line = Math.max(20, room - 2 * SIDE - (look.indent ?? 0) * INDENT);
  let lines = 0;
  // words break earlier than letters would fill the line
  for (const part of cell.text.split('\n')) lines += Math.max(1, Math.ceil((roughWidth(part) * wide * scale * (look.bold ? 1.08 : 1) * (part.includes(' ') ? 1.08 : 1)) / line));
  return lines > 1 || scale > 1 ? lines * LINE * scale + 3 : 0;
}

/** The column or row at `at`: the last whose edge is not behind it. Hidden ones are passed over. */
export function placeAt(edges: Float64Array, at: number): number {
  let from = 0;
  let to = edges.length - 1;
  while (from < to) {
    const middle = (from + to) >> 1;
    if (edges[middle + 1] <= at) from = middle + 1;
    else to = middle;
  }
  return Math.min(from, Math.max(0, edges.length - 2));
}

/** The first place in `layout.rows` whose row ends behind `at`. */
export function rowPlaceAt(layout: Layout, at: number): number {
  const { rows, top } = layout;
  let from = 0;
  let to = rows.length;
  while (from < to) {
    const middle = (from + to) >> 1;
    if (top[rows[middle] + 1] <= at) from = middle + 1;
    else to = middle;
  }
  return from;
}

/** So many of the frozen rows and columns that the rest keeps at least four tenths of the screen, `room` wide and high. */
export function frozenWithin(layout: Layout, frozen: { rows: number; columns: number }, room: { width: number; height: number }): { rows: number; columns: number } {
  let { rows, columns } = frozen;
  while (rows > 0 && layout.top[rows] > room.height * 0.6) rows--;
  while (columns > 0 && layout.left[columns] > room.width * 0.6) columns--;
  return { rows, columns };
}

/** The columns a cell's text is written over, first and one behind the last: a long one runs on over empty neighbours. */
export function reachOf(cells: Cell[], place: number, layout: Layout, merges: readonly Merge[]): [number, number] {
  const cell = cells[place];
  const { left } = layout;
  const { col, look } = cell;
  let from = col;
  let to = col + 1;
  if (cell.kind !== 'text' || look?.wrap || look?.turn) return [from, to];
  const missing = needs(cell, layout.wide) * 1.05 - (left[to] - left[from]);
  if (missing <= 0) return [from, to];
  let before = -1;
  let after = left.length - 1;
  for (let at = place - 1; at >= 0; at--) if (cells[at].text) { before = cells[at].col; break; }
  for (let at = place + 1; at < cells.length; at++) if (cells[at].text) { after = cells[at].col; break; }
  const align = look?.align ?? 'left';
  const share = align === 'center' ? missing / 2 : missing;
  if (align !== 'right') while (to < after && left[to] - left[col + 1] < share && !mergeOver(merges, to)) to++;
  if (align !== 'left') while (from - 1 > before && left[col] - left[from] < share && !mergeOver(merges, from - 1)) from--;
  return [from, to];
}

/** The width of the column with the row numbers. */
export const numbersWidth = (table: Table): number => Math.max(28, 12 + 7.5 * String(table.rows.length).length);

/** "3 rows, 1 column and 1 sheet are hidden"; empty when nothing is. */
export function hiddenLine(rows: number, columns: number, sheets: number): string {
  const parts = ([[rows, 'row'], [columns, 'column'], [sheets, 'sheet']] as const).filter(([count]) => count > 0).map(([count, word]) => `${count.toLocaleString('en-US')} ${word}${count === 1 ? '' : 's'}`);
  if (!parts.length) return '';
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
  return `${list} ${rows + columns + sheets === 1 ? 'is' : 'are'} hidden`;
}
