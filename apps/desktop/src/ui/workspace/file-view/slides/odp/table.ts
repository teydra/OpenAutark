// A table on an OpenDocument slide (24.12.2026). A cell asks its own style, then its row's and its column's usual one, then the
// table's template by where it stands: first row, last row, first column, last column, every other row, body.
// Owns: table:table to columns, rows and cells. Never: draws.

import type { Cell, Fill, Line, TextBody } from '../model.ts';
import { colorOf } from '../colors.ts';
import { get, kid, num } from '../tree.ts';
import type { El } from '../tree.ts';
import { autoOn, borderOf, fillOf, toneOf } from './look.ts';
import { points, said } from './styles.ts';
import type { Chain, Styles } from './styles.ts';
import { textOf } from './text.ts';
import type { TextSource } from './text.ts';

const COLUMNS = 200;
const ROWS = 2_000;
const EMPTY: TextBody = { paragraphs: [], pad: [7.09, 3.54, 7.09, 3.54], anchor: 'top', centered: false, wrap: true, scale: 1, fits: false, turn: 0, columns: 1 };

/** The elements of one name in the groups a table puts around them, each as often as it is repeated. */
function repeated(table: El, name: string, count: string, most: number): { all: El[]; cut: boolean } {
  const all: El[] = [];
  let cut = false;
  const walk = (el: El, depth: number): void => {
    for (const one of el.kids) {
      if (one.name === name) {
        const times = Math.max(1, Math.round(num(one, count) ?? 1));
        if (all.length + times > most) cut = true;
        for (let i = Math.min(times, most - all.length); i > 0; i--) all.push(one);
      } else if (depth < 6 && /^table-(header-|footer-)?(rows?|columns?)(-group)?$/.test(one.name)) walk(one, depth + 1);
    }
  };
  walk(table, 0);
  return { all, cut };
}

/** The template's styles for one place in the table, the strongest first. */
function templateFor(table: El, styles: Styles): (row: number, col: number, rows: number, cols: number) => El[] {
  const template = styles.named('table-template', get(table, 'table:template-name'));
  if (!template) return () => [];
  const uses = (name: string): boolean => get(table, `table:use-${name}-styles`) === 'true';
  const [firstRow, lastRow, firstCol, lastCol, bands, bars] = ['first-row', 'last-row', 'first-column', 'last-column', 'banding-rows', 'banding-columns'].map(uses);
  const of = (name: string): El[] => { const el = kid(template, name); return styles.chain('table-cell', get(el, 'table:style-name') ?? get(el, 'text:style-name')); };
  const known = new Map<string, El[]>();
  const kept = (name: string): El[] => { let chain = known.get(name); if (!chain) known.set(name, chain = of(name)); return chain; };
  return (row, col, rows, cols) => [
    ...(firstRow && row === 0 ? kept('first-row') : []), ...(lastRow && row === rows - 1 ? kept('last-row') : []),
    ...(firstCol && col === 0 ? kept('first-column') : []), ...(lastCol && col === cols - 1 ? kept('last-column') : []),
    ...(bands ? kept((row - (firstRow ? 1 : 0)) % 2 ? 'even-rows' : 'odd-rows') : []), ...(bars ? kept((col - (firstCol ? 1 : 0)) % 2 ? 'even-columns' : 'odd-columns') : []),
    ...kept('body'),
  ];
}

function borderIn(chain: Chain, side: string): Line | null {
  for (const style of chain) {
    // Which of them holds the border changed from version to version.
    for (const holder of ['table-cell-properties', 'graphic-properties', 'paragraph-properties']) {
      const el = kid(style, holder);
      const line = borderOf(get(el, `fo:border-${side}`) ?? get(el, 'fo:border'));
      if (line !== undefined) return line;
    }
  }
  return null;
}

function fillIn(chain: Chain, styles: Styles): Fill | null {
  for (const style of chain) {
    const fill = fillOf([style], styles);
    if (fill !== undefined) return fill;
    const color = said([style], 'table-cell-properties', 'fo:background-color');
    if (color) { const tone = colorOf(color); return tone ? { kind: 'color', color: tone, alpha: 1 } : null; }
  }
  return null;
}

/** `from`: as for a shape; its own chain stands behind the cells' styles. */
export function tableOf(table: El, from: TextSource, box: { w: number; h: number }): { columns: number[]; rows: { height: number; cells: Cell[] }[] } {
  const { styles, room } = from;
  const { all: cols, cut } = repeated(table, 'table-column', 'table:number-columns-repeated', COLUMNS);
  const { all: lines, cut: more } = repeated(table, 'table-row', 'table:number-rows-repeated', ROWS);
  if (cut || more) room.left = true;
  const width = (el: El): number | undefined => points(said(styles.chain('table-column', get(el, 'table:style-name')), 'table-column-properties', 'style:column-width'));
  const columns = cols.map((el) => Math.max(0, width(el) ?? box.w / Math.max(1, cols.length)));
  const template = templateFor(table, styles);
  const usual = [...styles.usual('table-cell'), ...from.chain];

  const rows: { height: number; cells: Cell[] }[] = [];
  for (const [row, tr] of lines.entries()) {
    const own = styles.chain('table-row', get(tr, 'table:style-name'));
    const height = points(said(own, 'table-row-properties', 'style:row-height')) ?? points(said(own, 'table-row-properties', 'style:min-row-height')) ?? box.h / Math.max(1, lines.length);
    const cells: Cell[] = [];
    let col = 0;
    for (const tc of tr.kids) {
      if (tc.name !== 'table-cell' && tc.name !== 'covered-table-cell') continue;
      const times = Math.max(1, Math.min(COLUMNS, Math.round(num(tc, 'table:number-columns-repeated') ?? 1)));
      if (tc.name === 'covered-table-cell') { col += times; continue; }
      for (let i = 0; i < times && col < columns.length && room.cells > 0; i++, col++) {
        room.cells--;
        const name = get(tc, 'table:style-name') ?? get(tr, 'table:default-cell-style-name') ?? get(cols[col], 'table:default-cell-style-name');
        const chain = [...styles.chain('table-cell', name), ...template(row, col, lines.length, columns.length)];
        const fill = fillIn(chain, styles);
        const across = Math.max(1, Math.min(columns.length - col, num(tc, 'table:number-columns-spanned') ?? 1));
        const down = Math.max(1, Math.min(lines.length - row, num(tc, 'table:number-rows-spanned') ?? 1));
        const tone = toneOf(fill);
        const text = textOf(tc, { ...from, chain: [...chain, ...usual], auto: tone ? autoOn(tone) : from.auto });
        const place = said(chain, 'table-cell-properties', 'style:vertical-align');
        if (text && (place === 'middle' || place === 'bottom')) text.anchor = place;
        // A cell always breaks its lines, whatever the usual shape does.
        if (text) { text.wrap = true; text.centered = false; }
        cells.push({ text: text ?? EMPTY, across, down, fill, lines: ['left', 'top', 'right', 'bottom'].map((side) => borderIn(chain, side)) });
      }
    }
    rows.push({ height: Math.max(0, height), cells });
    if (room.cells <= 0) { if (row < lines.length - 1) room.left = true; break; }
  }
  return { columns, rows };
}
