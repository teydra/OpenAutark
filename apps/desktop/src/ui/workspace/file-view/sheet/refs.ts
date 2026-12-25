// "B7" and "A1:D9", as spreadsheets name their cells (24.12.2026).
// Owns: the way from those names to rows and columns counted from 0. Never: a sheet's name in front of them.

import type { Merge } from './model.ts';

/** "B7" → row 6, column 1; -1 for a part that is not there ("B:B", "7:7"). "$" does not count. */
export function refOf(ref: string): { row: number; col: number } {
  let col = 0;
  let row = 0;
  for (let at = 0; at < ref.length; at++) {
    const code = ref.charCodeAt(at) & 0xdf; // also small letters
    if (code >= 65 && code <= 90 && ref.charCodeAt(at) > 64) col = col * 26 + code - 64;
    else if (ref.charCodeAt(at) >= 48 && ref.charCodeAt(at) <= 57) row = row * 10 + ref.charCodeAt(at) - 48;
  }
  return { row: row - 1, col: col - 1 };
}

/** "A1:D9" as the area it names; undefined when it names none. */
export function areaOf(ref: string | undefined): Merge | undefined {
  if (!ref) return undefined;
  const [one, other = one] = ref.split(':').map(refOf);
  const row = Math.min(one.row, other.row);
  const col = Math.min(one.col, other.col);
  return row < 0 || col < 0 ? undefined : { row, col, rows: Math.abs(one.row - other.row) + 1, cols: Math.abs(one.col - other.col) + 1 };
}
