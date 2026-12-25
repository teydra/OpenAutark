// The last step of every reader (24.12.2026). Programs style whole columns down to row 1,048,576, so a price list of forty rows
// would scroll for minutes through nothing; and a merged cell keeps its right and lower lines on cells nobody sees. This cuts
// a table to what somebody filled in and gives merged cells their own lines.
// Owns: a table's end, its width, merges inside it, the order of cells in a row. Never: a text or a value.

import { SHEET_LIMITS, shows, type Cell, type Row, type Table } from './model.ts';

/** Empty but coloured or framed cells beyond the last text that still belong to the picture: the rest of a form. */
const EDGE = { rows: 100, columns: 20 };

export const says = (cell: Cell): boolean => !!(cell.text || cell.note || cell.link);

/** The cell at `col`, found by halves; undefined for an empty one. */
export function cellAt(row: Row | undefined, col: number): Cell | undefined {
  if (!row) return undefined;
  const { cells } = row;
  let from = 0;
  let to = cells.length;
  while (from < to) {
    const middle = (from + to) >> 1;
    if (cells[middle].col < col) from = middle + 1;
    else to = middle;
  }
  return cells[from]?.col === col ? cells[from] : undefined;
}

/** Puts `cell` into its place in the row, over the one that stood there. */
export function putCell(table: Table, at: number, cell: Cell): void {
  const row = (table.rows[at] ??= { cells: [] });
  const place = row.cells.findIndex((other) => other.col >= cell.col);
  if (place < 0) row.cells.push(cell);
  else row.cells.splice(place, row.cells[place].col === cell.col ? 1 : 0, cell);
}

export function tidy(table: Table): Table {
  const { rows } = table;
  let textRow = -1;
  let textCol = -1;
  let lookRow = -1;
  let lookCol = -1;
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    if (!row) continue;
    let last = -1;
    let sorted = true;
    for (const cell of row.cells) {
      if (cell.col < last) sorted = false;
      last = cell.col;
      if (says(cell)) { textRow = index; textCol = Math.max(textCol, cell.col); }
      else { lookRow = index; lookCol = Math.max(lookCol, cell.col); }
    }
    if (!sorted) row.cells.sort((one, other) => one.col - other.col);
  }
  for (const float of table.floats) {
    const row = float.to?.row ?? float.from.row + Math.ceil((float.size?.height ?? 0) / table.rowHeight);
    const col = float.to?.col ?? float.from.col + Math.ceil((float.size?.width ?? 0) / 64);
    textRow = Math.max(textRow, Math.min(row, SHEET_LIMITS.rows - 1));
    textCol = Math.max(textCol, Math.min(col, SHEET_LIMITS.columns - 1));
  }
  const height = Math.max(textRow + 1, Math.min(lookRow + 1, textRow + 1 + EDGE.rows));
  const width = Math.max(textCol + 1, Math.min(lookCol + 1, textCol + 1 + EDGE.columns));
  // a sheet nobody wrote in has nothing to show, whatever its colours
  rows.length = textRow < 0 ? 0 : height;
  table.width = textRow < 0 ? 0 : width;
  table.columns.length = Math.min(table.columns.length, table.width);
  if (lookCol >= width) for (const row of rows) if (row && row.cells.length && row.cells[row.cells.length - 1].col >= width) row.cells = row.cells.filter((cell) => cell.col < width);

  table.merges = table.merges.slice(0, SHEET_LIMITS.merges).filter((merge) => merge.row < rows.length && merge.col < width && merge.rows > 0 && merge.cols > 0 && merge.rows * merge.cols > 1)
    .map((merge) => ({ ...merge, rows: Math.min(merge.rows, rows.length - merge.row), cols: Math.min(merge.cols, width - merge.col) }));
  for (const merge of table.merges) {
    const right = cellAt(rows[merge.row], merge.col + merge.cols - 1)?.look?.right;
    const bottom = cellAt(rows[merge.row + merge.rows - 1], merge.col)?.look?.bottom;
    const first = cellAt(rows[merge.row], merge.col);
    if ((right || bottom) && (first?.look?.right !== right || first?.look?.bottom !== bottom)) {
      putCell(table, merge.row, { ...(first ?? { col: merge.col, text: '', kind: 'text' as const }), look: { ...first?.look, ...(right ? { right } : {}), ...(bottom ? { bottom } : {}) } });
    }
  }
  table.frozen = { rows: Math.min(table.frozen.rows, rows.length), columns: Math.min(table.frozen.columns, table.width) };
  return table;
}

/** Whether a cell is worth keeping: it says something, or its look shows. */
export const keeps = (cell: Cell): boolean => says(cell) || shows(cell.look);
