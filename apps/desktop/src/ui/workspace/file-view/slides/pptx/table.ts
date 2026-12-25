// A table on a slide (24.12.2026). Its cells say little themselves: fills, lines and bold headings come from a table style, by
// where a cell stands (first row, every other row …). PowerPoint writes the styles a deck uses into it, other programs only
// their number; for those the usual style is kept here.
// Owns: a:tbl to columns, rows and cells. Never: draws.

import type { Cell, Fill, Line, Paint, TextBody } from '../model.ts';
import { down, flag, get, kid, kidsOf, num, treeOf } from '../tree.ts';
import type { El } from '../tree.ts';
import { EMU, fillOf, lineOf, paintOf, themeFill, themeLine } from './look.ts';
import type { Look } from './look.ts';
import { textOf } from './text.ts';
import type { TextBase, TextSource } from './text.ts';

type Source = Omit<TextSource, 'bodies' | 'lists'> & { lists: (El | undefined)[]; tables: El | undefined };

/** "Medium style 2", the one every new table has, by the numbers of its colours. */
const USUAL: Record<string, string> = {
  '{073A0DAA-6AF3-43AB-8588-CEC1D06C72B9}': 'dk1', '{21E4AEA4-8DFA-4A89-87EB-49C32662AFE0}': 'accent2', '{F5AB1C69-6EDB-4FF4-983F-18BD219EF322}': 'accent3',
  '{00A15C55-8517-42AA-B614-E9B94910E393}': 'accent4', '{7DF18680-E054-41AD-8BC1-D1AEF772440D}': 'accent5', '{93296810-A885-4BE3-A3E7-6D5BEEA58F35}': 'accent6',
};
const NO_STYLE = '{2D5ABB26-0587-4C30-8999-92F81FD0307C}';
const GRID = '{5940675A-B579-460E-94D1-54222C63F5DA}';

function usualStyle(id: string): El | undefined {
  if (id === NO_STYLE) return undefined;
  const lines = (color: string, width: number, ...sides: string[]): string => `<tcBdr>${sides.map((side) => `<${side}><ln w="${width}"><solidFill><schemeClr val="${color}"/></solidFill></ln></${side}>`).join('')}</tcBdr>`;
  const all = ['left', 'right', 'top', 'bottom', 'insideH', 'insideV'];
  if (id === GRID) return treeOf(`<tblStyle><wholeTbl><tcTxStyle><schemeClr val="tx1"/></tcTxStyle><tcStyle>${lines('tx1', 12_700, ...all)}</tcStyle></wholeTbl></tblStyle>`).root;
  const color = USUAL[id] ?? 'accent1';
  const fill = (change = ''): string => `<fill><solidFill><schemeClr val="${color}">${change}</schemeClr></solidFill></fill>`;
  const strong = (name: string, border = ''): string => `<${name}><tcTxStyle b="on"><schemeClr val="lt1"/></tcTxStyle><tcStyle>${border}${fill()}</tcStyle></${name}>`;
  return treeOf(`<tblStyle><wholeTbl><tcTxStyle><schemeClr val="dk1"/></tcTxStyle><tcStyle>${lines('lt1', 12_700, ...all)}${fill('<tint val="20000"/>')}</tcStyle></wholeTbl>`
    + `<band1H><tcStyle>${fill('<tint val="40000"/>')}</tcStyle></band1H><band1V><tcStyle>${fill('<tint val="40000"/>')}</tcStyle></band1V>`
    + `${strong('lastCol')}${strong('firstCol')}${strong('lastRow', lines('lt1', 38_100, 'top'))}${strong('firstRow', lines('lt1', 38_100, 'bottom'))}</tblStyle>`).root;
}

/** One rule of the style and the cells it holds for, the strongest first. */
interface Rule { style: El; top: number; bottom: number; left: number; right: number }

function rulesFor(row: number, col: number, rows: number, cols: number, style: El | undefined, pr: El | undefined): Rule[] {
  const out: Rule[] = [];
  const add = (name: string, holds: boolean, top: number, bottom: number, left: number, right: number): void => {
    const el = holds ? kid(style, name) : undefined;
    if (el) out.push({ style: el, top, bottom, left, right });
  };
  const [firstRow, lastRow, firstCol, lastCol] = [flag(pr, 'firstRow') ?? false, flag(pr, 'lastRow') ?? false, flag(pr, 'firstCol') ?? false, flag(pr, 'lastCol') ?? false];
  add('firstRow', firstRow && row === 0, 0, 0, 0, cols - 1);
  add('lastRow', lastRow && row === rows - 1, rows - 1, rows - 1, 0, cols - 1);
  add('firstCol', firstCol && col === 0, 0, rows - 1, 0, 0);
  add('lastCol', lastCol && col === cols - 1, 0, rows - 1, cols - 1, cols - 1);
  const plain = !(firstRow && row === 0) && !(lastRow && row === rows - 1);
  add((row - (firstRow ? 1 : 0)) % 2 ? 'band2H' : 'band1H', (flag(pr, 'bandRow') ?? false) && plain, row, row, 0, cols - 1);
  add((col - (firstCol ? 1 : 0)) % 2 ? 'band2V' : 'band1V', (flag(pr, 'bandCol') ?? false) && plain, 0, rows - 1, col, col);
  add('wholeTbl', true, 0, rows - 1, 0, cols - 1);
  return out;
}

function fillFor(tcPr: El | undefined, rules: Rule[], from: Source): Fill | null {
  const own = fillOf(tcPr, from.look, from.rels);
  if (own !== undefined) return own;
  for (const { style } of rules) {
    const said = kid(style, 'tcStyle');
    const fill = fillOf(kid(said, 'fill'), from.look, from.rels) ?? themeFill(kid(said, 'fillRef'), from.look);
    if (fill !== undefined) return fill;
  }
  return null;
}

const SIDES = [['lnL', 'left', 'insideV'], ['lnT', 'top', 'insideH'], ['lnR', 'right', 'insideV'], ['lnB', 'bottom', 'insideH']] as const;

function linesFor(tcPr: El | undefined, rules: Rule[], at: { top: number; bottom: number; left: number; right: number }, from: Source): (Line | null)[] {
  return SIDES.map(([own, outer, inner]) => {
    const said = kid(tcPr, own);
    if (said && fillOf(said, from.look, from.rels) !== undefined) return lineOf([said], from.look, from.rels);
    for (const rule of rules) {
      const name = rule[outer] === at[outer] ? outer : inner;
      const el = down(rule.style, 'tcStyle', 'tcBdr', name);
      if (!el) continue;
      const ref = kid(el, 'lnRef');
      return lineOf([kid(el, 'ln') ?? themeLine(ref, from.look)], from.look, from.rels, paintOf(ref, from.look));
    }
    return null;
  });
}

function lettersFor(rules: Rule[], look: Look): TextBase {
  const base: TextBase = {};
  let paint: Paint | undefined;
  for (const { style } of rules) {
    const said = kid(style, 'tcTxStyle');
    paint ??= paintOf(said, look) ?? paintOf(kid(said, 'fontRef'), look);
    base.bold ??= flag(said, 'b');
    base.italic ??= flag(said, 'i');
  }
  if (paint) base.paint = paint;
  return base;
}

const EMPTY: TextBody = { paragraphs: [], pad: [7.2, 3.6, 7.2, 3.6], anchor: 'top', centered: false, wrap: true, scale: 1, fits: false, turn: 0, columns: 1 };

/** `sx`, `sy`: how much the group the table stands in stretches it. */
export function tableOf(tbl: El, from: Source, sx: number, sy: number): { columns: number[]; rows: { height: number; cells: Cell[] }[] } {
  const pr = kid(tbl, 'tblPr');
  const styleId = kid(pr, 'tableStyleId')?.kids[0]?.text.trim() ?? '';
  const style = kidsOf(from.tables, 'tblStyle').find((one) => get(one, 'styleId') === styleId) ?? (styleId ? usualStyle(styleId) : undefined);
  const size = (value: number | undefined, scale: number): number => Math.max(0, Math.min(20_000, ((value ?? 0) / EMU) * scale));
  const columns = kidsOf(kid(tbl, 'tblGrid'), 'gridCol').slice(0, 200).map((one) => size(num(one, 'w'), sx));
  const lines = kidsOf(tbl, 'tr');
  const rows: { height: number; cells: Cell[] }[] = [];
  for (const [row, tr] of lines.entries()) {
    const cells: Cell[] = [];
    for (const [col, tc] of kidsOf(tr, 'tc').entries()) {
      if (flag(tc, 'hMerge') || flag(tc, 'vMerge')) continue; // under the cell it was joined with
      if (from.room.cells <= 0 || col >= columns.length) { from.room.left ||= from.room.cells <= 0; break; }
      from.room.cells--;
      const across = Math.max(1, Math.min(columns.length - col, num(tc, 'gridSpan') ?? 1));
      const deep = Math.max(1, Math.min(lines.length - row, num(tc, 'rowSpan') ?? 1));
      const tcPr = kid(tc, 'tcPr');
      const rules = rulesFor(row, col, lines.length, columns.length, style, pr);
      const anchor = get(tcPr, 'anchor');
      const vert = get(tcPr, 'vert') ?? '';
      const body: El = {
        name: 'bodyPr', kids: [], text: '',
        attrs: ` lIns="${num(tcPr, 'marL') ?? 91_440}" tIns="${num(tcPr, 'marT') ?? 45_720}" rIns="${num(tcPr, 'marR') ?? 91_440}" bIns="${num(tcPr, 'marB') ?? 45_720}" anchor="${anchor === 'ctr' || anchor === 'b' ? anchor : 't'}" vert="${/^\w+$/.test(vert) ? vert : 'horz'}"`,
      };
      const text = textOf(kid(tc, 'txBody'), { ...from, base: lettersFor(rules, from.look), bodies: [body], lists: [down(tc, 'txBody', 'lstStyle'), ...from.lists.slice(1)] });
      cells.push({ text: text ?? EMPTY, across, down: deep, fill: fillFor(tcPr, rules, from), lines: linesFor(tcPr, rules, { top: row, bottom: row + deep - 1, left: col, right: col + across - 1 }, from) });
    }
    rows.push({ height: size(num(tr, 'h'), sy), cells });
    if (from.room.cells <= 0 && row < lines.length - 1) { from.room.left = true; break; }
  }
  return { columns, rows };
}
