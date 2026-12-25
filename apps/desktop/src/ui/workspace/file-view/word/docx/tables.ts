// A table of a docx: which cells are merged, and where each line and ground comes from – the table's style, its looks for the first
// row, the bands and the corners, the table itself, then the cell. The order in which they win is the file format's own.
// Owns: that. Never: reads the text of a cell (story.ts, `inner`).

import { hexColour, paragraph, WORD_LIMITS, type Block, type Cell, type Edges, type Line, type Row, type Table } from '../model.ts';
import { allEdges, lay, shading, type AllEdges } from './props.ts';
import type { Setting, Story } from './story.ts';
import { layLayer, type TableLayer, type TableStyle } from './styles.ts';
import { at, elems, isOn, kid, points, toggle, unwrapped, val, type Elem } from './xml-tree.ts';

interface Place { tc: Elem; tcPr?: Elem; column: number; cell: Cell; /** The cell above it goes on here. */ under?: Place; /** Others were merged into it: its `tc` is a copy. */ joined?: boolean }

/** From so many blocks on, a table of one cell without lines or ground is the document itself: as plain blocks it is drawn part by part. */
const LONG = 40;

/** Rows and cells may be wrapped in content controls and tracked changes. */
function* inside(of: Elem, name: string): Generator<Elem> {
  for (const one of unwrapped(elems(of), (one) => /^w:(?:sdt|sdtContent|customXml|ins|moveTo)$/.test(one.name))) if (one.name === name) yield one;
}

const count = (raw: string | undefined): number => { const n = Number(raw ?? 1); return Number.isInteger(n) && n > 0 ? Math.min(n, WORD_LIMITS.columns) : 1; };

export function tableBlocks(tbl: Elem, story: Story, setting: Setting): Block[] {
  const { shared } = story;
  const { theme, styles } = shared;
  const rowElems = [...inside(tbl, 'w:tr')].filter((tr) => !kid(kid(tr, 'w:trPr'), 'w:del'));
  if (setting.depth >= WORD_LIMITS.nesting) // too deep to draw as a table: its words, one cell after the other
    return rowElems.flatMap((tr) => [...inside(tr, 'w:tc')].flatMap((tc) => story.inner(tc, setting)));

  const tblPr = kid(tbl, 'w:tblPr');
  const style = styles.table(val(tblPr, 'w:tblStyle'));
  const grid = [...elems(kid(tbl, 'w:tblGrid'), 'w:gridCol')].slice(0, WORD_LIMITS.columns).map((column) => points(at(column, 'w:w')) ?? 0);

  // Where every cell stands, before anything is read: a look for "the last row" needs to know which one that is.
  const rows: { tr: Elem; places: Place[] }[] = [];
  let above: Place[] = [];
  let columns = grid.length;
  let full = false; // more cells than fit: said once those that do are read, because a cut document reads no further
  for (const tr of rowElems) {
    if (shared.left.cells <= 0) { full = true; break; }
    const places: Place[] = [];
    let column = Number(val(kid(tr, 'w:trPr'), 'w:gridBefore') ?? 0);
    column = column > 0 && column < WORD_LIMITS.columns ? Math.floor(column) : 0;
    if (column) places.push({ tc: { name: 'w:tc', attrs: '', kids: [] }, column: 0, cell: { blocks: [], across: column, down: 1 } });
    for (const tc of inside(tr, 'w:tc')) {
      shared.left.cells--;
      const tcPr = kid(tc, 'w:tcPr');
      const across = count(val(tcPr, 'w:gridSpan'));
      const before = places[places.length - 1];
      if (before && (val(tcPr, 'w:hMerge') === 'continue' || (kid(tcPr, 'w:hMerge') && val(tcPr, 'w:hMerge') === undefined) || column + across > WORD_LIMITS.columns)) {
        if (column + across <= WORD_LIMITS.columns) { before.cell.across += across; column += across; }
        if (!before.joined) { before.joined = true; before.tc = { ...before.tc, kids: [...before.tc.kids] }; }
        for (const one of tc.kids) before.tc.kids.push(one);
        continue;
      }
      const place: Place = { tc, tcPr, column, cell: { blocks: [], across, down: 1 } };
      const merge = kid(tcPr, 'w:vMerge');
      if (merge && at(merge, 'w:val') !== 'restart') {
        const over = above.find((one) => one.column === column);
        if (over) { place.under = over.under ?? over; place.under.cell.down++; }
      }
      places.push(place);
      column += across;
    }
    columns = Math.max(columns, column);
    rows.push({ tr, places });
    above = places;
  }

  const look = tableLook(kid(tblPr, 'w:tblLook'));
  const lines = lay(style.whole.edges, allEdges(kid(tblPr, 'w:tblBorders'), theme));
  const tableGround = shading(kid(tblPr, 'w:shd'), theme);
  const out: Row[] = [];
  for (const [index, { tr, places }] of rows.entries()) {
    if (shared.doc.cut) break; // only empty rows would follow
    const rowLines = lay(lines, allEdges(kid(kid(tr, 'w:tblPrEx'), 'w:tblBorders'), theme));
    const cells: Cell[] = [];
    for (const place of places) {
      const { cell, tcPr, column } = place;
      const until = column + cell.across;
      const layers = layersFor(style, look, index, rows.length, column, until, columns);
      const whole = layers.reduce(layLayer, style.whole);
      const blocks = trimmed(story.inner(place.tc, { run: whole.run, para: whole.para, depth: setting.depth + 1, margin: setting.margin }));
      if (place.under) { // a cell that is hidden under the one above: normally empty, but if there are words they are kept
        if (blocks.some((block) => block.kind !== 'paragraph' || block.inlines.length > 0)) for (const one of blocks) place.under.cell.blocks.push(one);
        continue;
      }
      cell.blocks = blocks;
      const ground = hexColour(shading(kid(tcPr, 'w:shd'), theme) ?? whole.ground ?? tableGround);
      if (ground) cell.ground = ground;
      const stand = val(tcPr, 'w:vAlign');
      if (stand === 'center') cell.stand = 'middle'; else if (stand === 'bottom') cell.stand = 'bottom';
      const edges = cellEdges(rowLines, layers, allEdges(kid(tcPr, 'w:tcBorders'), theme), { top: index === 0, bottom: index + cell.down >= rows.length, left: column === 0, right: until >= columns });
      if (edges) cell.edges = edges;
      cells.push(cell);
    }
    out.push(toggle(kid(tr, 'w:trPr'), 'w:tblHeader') ? { cells, header: true } : { cells });
  }
  if (full) shared.doc.cut = true;
  if (!out.length) return [];
  const [only] = out[0].cells;
  if (out.length === 1 && out[0].cells.length === 1 && !only.edges && !only.ground && only.blocks.length > LONG) return only.blocks;
  const table: Table = { kind: 'table', rows: out, widths: grid.some((width) => width > 0) ? grid : [] };
  const align = val(tblPr, 'w:jc');
  if (align === 'center') table.align = 'center'; else if (align === 'right' || align === 'end') table.align = 'end';
  if (toggle(tblPr, 'w:bidiVisual')) table.rtl = true;
  return [table];
}

/** Behind a table inside a cell the format demands an empty paragraph: no room is kept for it. */
function trimmed(blocks: Block[]): Block[] {
  const last = blocks[blocks.length - 1];
  if (blocks.length > 1 && last.kind === 'paragraph' && last.inlines.length === 0 && !last.mark && blocks[blocks.length - 2].kind === 'table') return blocks.slice(0, -1);
  return blocks.length ? blocks : [paragraph()];
}

interface Look { firstRow: boolean; lastRow: boolean; firstColumn: boolean; lastColumn: boolean; rowBands: boolean; columnBands: boolean }

function tableLook(of: Elem | undefined): Look {
  const bits = parseInt(at(of, 'w:val') ?? '0', 16) || 0;
  const flag = (name: string, bit: number): boolean => { const own = at(of, name); return own === undefined ? (bits & bit) !== 0 : isOn(own); };
  return { firstRow: flag('w:firstRow', 0x20), lastRow: flag('w:lastRow', 0x40), firstColumn: flag('w:firstColumn', 0x80), lastColumn: flag('w:lastColumn', 0x100), rowBands: !flag('w:noHBand', 0x200), columnBands: !flag('w:noVBand', 0x400) };
}

/** The style's special looks that hold for one cell, the weakest first. */
function layersFor(style: TableStyle, look: Look, row: number, rows: number, column: number, until: number, columns: number): TableLayer[] {
  if (!style.parts.size) return [];
  const top = look.firstRow && row === 0;
  const bottom = look.lastRow && row === rows - 1 && !top;
  const left = look.firstColumn && column === 0;
  const right = look.lastColumn && until >= columns && !left;
  const names: string[] = [];
  const odd = (index: number, size: number): boolean => Math.floor(index / size) % 2 === 1;
  if (look.columnBands && !left && !right) names.push(odd(column - (look.firstColumn ? 1 : 0), style.columnBand) ? 'band2Vert' : 'band1Vert');
  if (look.rowBands && !top && !bottom) names.push(odd(row - (look.firstRow ? 1 : 0), style.rowBand) ? 'band2Horz' : 'band1Horz');
  if (left) names.push('firstCol');
  if (right) names.push('lastCol');
  if (top) names.push('firstRow');
  if (bottom) names.push('lastRow');
  if (top || bottom) { if (left) names.push(top ? 'nwCell' : 'swCell'); if (right) names.push(top ? 'neCell' : 'seCell'); }
  return names.flatMap((name) => style.parts.get(name) ?? []);
}

/** The four lines of a cell: the table's outer ones only where the cell stands at its edge, the inner ones elsewhere. */
function cellEdges(table: AllEdges, layers: TableLayer[], own: AllEdges, stands: { top: boolean; bottom: boolean; left: boolean; right: boolean }): Edges | undefined {
  let top = stands.top ? table.top : table.across;
  let bottom = stands.bottom ? table.bottom : table.across;
  let left = stands.left ? table.left : table.between;
  let right = stands.right ? table.right : table.between;
  for (const { edges } of layers) { // a special look draws around its own cells, so its outer lines count at both ends
    top = edges.top ?? (edges.top === null ? null : top);
    bottom = edges.bottom ?? (edges.bottom === null ? null : bottom);
    if (stands.left && edges.left !== undefined) left = edges.left; else if (!stands.left && edges.between !== undefined) left = edges.between;
    if (stands.right && edges.right !== undefined) right = edges.right; else if (!stands.right && edges.between !== undefined) right = edges.between;
  }
  const said = (cell: Line | null | undefined, under: Line | null | undefined): Line | undefined => (cell === undefined ? under : cell) ?? undefined;
  const out: Edges = {};
  const lines = { top: said(own.top, top), right: said(own.right, right), bottom: said(own.bottom, bottom), left: said(own.left, left) };
  for (const side of ['top', 'right', 'bottom', 'left'] as const) { const line = lines[side]; if (line) out[side] = line; }
  return Object.keys(out).length ? out : undefined;
}
