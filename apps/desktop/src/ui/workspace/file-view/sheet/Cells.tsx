// The cells of one pane of a sheet (24.12.2026). A sheet has up to four panes - the frozen corner, the frozen rows, the frozen
// columns, the rest - and each draws a stretch of rows and columns the same way: thin lines, fills, borders, words, merged
// cells, pictures. Rows come in blocks, and a block that is already on the page is not drawn again while somebody scrolls.
// Owns: those elements. Never: which stretch is seen (Grid.tsx), or a place or a colour (layout.ts, paint.ts).

import type { JSX } from 'preact';
import { memo } from 'preact/compat';
import { BlobImage } from '../Parsed.tsx';
import { mergeOver, reachOf, type Layout } from './layout.ts';
import type { Cell, Float, Look, Merge, Table } from './model.ts';
import { px, type Painter } from './paint.ts';
import { cellAt } from './tidy.ts';

/** One sheet, ready to be drawn. */
export interface Scene { table: Table; layout: Layout; paint: Painter }

/** A stretch of columns: the first, and one behind the last. */
interface Across { first: number; last: number }

const kindClass = { text: '', number: ' is-number', flag: ' is-flag' };

/** Fill, lines, words and the note's mark of one cell, `x` and `width` in its row. */
function parts(out: JSX.Element[], key: string, scene: Scene, cell: Cell | undefined, look: Look | undefined, x: number, width: number): void {
  const { paint } = scene;
  // a pixel to the left and above, where the neighbour's thin line runs: two cells share one line
  const place = `left:${px(x)};width:calc(${px(width)} + 1px);`;
  const { fill, lines } = paint.dress(look);
  if (fill) out.push(<i key={`${key}f`} class="sheet-fill" style={place + fill} />);
  if (lines) out.push(<i key={`${key}l`} class="sheet-lines" style={place + lines} />);
  if (cell?.note) out.push(<i key={`${key}n`} class="sheet-mark" style={`left:${px(x + width)};`} />);
}

function words(out: JSX.Element[], key: string, scene: Scene, cell: Cell, x: number, width: number, ground = false): void {
  const { paint } = scene;
  const ink = cell.ink ? paint.ink(cell.ink, cell.look) : '';
  if (ground) out.push(<i key={`${key}g`} class="sheet-ground" style={`left:${px(x)};width:calc(${px(width)} - 1px);`} />);
  out.push(<span key={`${key}t`} class={`sheet-text${kindClass[cell.kind]}${cell.link ? ' is-link' : ''}`}
    style={`left:${px(x)};width:${px(width)};${paint.dress(cell.look).letters}${ink}`}>{cell.text}</span>);
}

function rowOf(scene: Scene, at: number, { first, last }: Across, x: number, y: number): JSX.Element {
  const { table, layout } = scene;
  const { left, top, mergesAt } = layout;
  const row = table.rows[at];
  const cells = row?.cells ?? [];
  const merges = mergesAt(at);
  const out: JSX.Element[] = [];
  let place = 0;
  while (place < cells.length && cells[place].col < first) place++;

  const write = (index: number) => {
    const cell = cells[index];
    if (mergeOver(merges, cell.col) || left[cell.col + 1] === left[cell.col]) return;
    const [from, to] = reachOf(cells, index, layout, merges);
    if (to <= first || from >= last) return;
    // the thin lines end where a text runs on over them, unless its neighbours have a ground of their own
    let bare = to - from > 1 && !cell.look?.fill;
    for (let near = index - 1; bare && near >= 0 && cells[near].col >= from; near--) if (cells[near].look?.fill) bare = false;
    for (let near = index + 1; bare && near < cells.length && cells[near].col < to; near++) if (cells[near].look?.fill) bare = false;
    if (bare && (row?.look || table.columns[from]?.look || table.columns[to - 1]?.look)) bare = false;
    words(out, `${cell.col}`, scene, cell, left[from] - x, left[to] - left[from], bare);
  };

  // a long text that begins before the stretch, or behind it, and runs into it
  for (let index = place - 1; index >= 0; index--) if (cells[index].text) { write(index); break; }
  for (let col = first; col < last; col++) {
    const cell = cells[place]?.col === col ? cells[place++] : undefined;
    const width = left[col + 1] - left[col];
    if (!width || mergeOver(merges, col)) continue;
    const look = cell ? cell.look : row?.look ?? table.columns[col]?.look;
    if (look || cell?.note) parts(out, `${col}`, scene, cell, look, left[col] - x, width);
    if (cell?.text) write(place - 1);
  }
  for (let index = place; index < cells.length; index++) if (cells[index].text) { write(index); break; }
  return <div key={at} class="sheet-row" style={`top:${px(top[at] - y)};height:${px(top[at + 1] - top[at])};`}>{out}</div>;
}

/** The rows `from` … `to` of layout.rows. */
const Rows = memo(function Rows(props: Across & { scene: Scene; from: number; to: number; x: number; y: number }) {
  const { scene, from, to, x, y } = props;
  const out: JSX.Element[] = [];
  for (let place = from; place < to; place++) out.push(rowOf(scene, scene.layout.rows[place], props, x, y));
  return <>{out}</>;
});

/** The merged cells that touch the stretch, each drawn once, over the lines and fills of what it covers. */
function mergedCells(scene: Scene, from: number, to: number, { first, last }: Across, x: number, y: number): JSX.Element[] {
  const { table, layout: { left, top, rows, mergesAt }, paint } = scene;
  if (!table.merges.length) return [];
  const seen = new Set<Merge>();
  for (let place = from; place < to; place++) for (const merge of mergesAt(rows[place])) if (merge.col < last && merge.col + merge.cols > first) seen.add(merge);
  return [...seen].map((merge) => {
    const cell = cellAt(table.rows[merge.row], merge.col);
    const out: JSX.Element[] = [];
    const width = left[merge.col + merge.cols] - left[merge.col];
    if (!paint.dress(cell?.look).fill) out.push(<i key="g" class="sheet-ground" />);
    parts(out, '', scene, cell, cell?.look, 0, width);
    if (cell?.text) words(out, '', scene, cell, 0, width);
    return <div key={`${merge.row} ${merge.col}`} class="sheet-merged" style={`left:${px(left[merge.col] - x)};top:${px(top[merge.row] - y)};width:${px(width)};height:${px(top[merge.row + merge.rows] - top[merge.row])};`}>{out}</div>;
  });
}

/** A picture's or text box's place on the sheet: left, top, right, bottom. */
export function boxOf(float: Float, { left, top }: Layout): [number, number, number, number] {
  const edge = (edges: Float64Array, at: number, more: number) => {
    const place = Math.min(at, edges.length - 1);
    return edges[place] + Math.max(0, Math.min(more, place < edges.length - 1 && !float.size ? edges[place + 1] - edges[place] : more));
  };
  const x = edge(left, float.from.col, float.from.dx);
  const y = edge(top, float.from.row, float.from.dy);
  return float.to ? [x, y, edge(left, float.to.col, float.to.dx), edge(top, float.to.row, float.to.dy)] : [x, y, x + (float.size?.width ?? 0), y + (float.size?.height ?? 0)];
}

export interface PaneProps extends Across {
  scene: Scene;
  /** The rows of layout.rows it draws, … */
  from: number;
  to: number;
  /** … so many in a block. */
  step: number;
  /** What of the sheet lies in its upper left corner. */
  x: number;
  y: number;
  /** The cell somebody tapped. */
  picked?: { row: number; col: number } | null;
}

export function Pane({ scene, from, to, step, first, last, x, y, picked }: PaneProps) {
  const { table, layout } = scene;
  const { left, top, rows } = layout;
  if (from >= to || first >= last) return null;
  const blocks: JSX.Element[] = [];
  for (let at = Math.floor(from / step) * step; at < to; at += step) blocks.push(<Rows key={at} scene={scene} from={Math.max(at, from)} to={Math.min(at + step, to)} first={first} last={last} x={x} y={y} />);
  const rules: JSX.Element[] = [];
  const [above, below] = [top[rows[from]], top[rows[to - 1] + 1]];
  if (table.grid) for (let col = first; col < last; col++) if (left[col + 1] > left[col]) rules.push(<i key={col} class="sheet-rule" style={`left:${px(left[col + 1] - x)};top:${px(above - y)};height:${px(below - above)};`} />);
  const floats = table.floats.map((float, index) => {
    const [l, t, r, b] = boxOf(float, layout);
    if (r <= l || b <= t || r <= left[first] || l >= left[last] || b <= above || t >= below) return null;
    const style = { left: px(l - x), top: px(t - y), width: px(r - l), height: px(b - t) };
    return float.picture ? <BlobImage key={index} blob={float.picture} class="sheet-picture" style={style} /> : <div key={index} class="sheet-box" style={style}>{float.text}</div>;
  });
  const merge = picked ? mergeOver(layout.mergesAt(picked.row), picked.col) : undefined;
  const spot = picked && { row: merge?.row ?? picked.row, col: merge?.col ?? picked.col, rows: merge?.rows ?? 1, cols: merge?.cols ?? 1 };
  return (
    <>
      {rules}{blocks}{mergedCells(scene, from, to, { first, last }, x, y)}{floats}
      {spot && <i class="sheet-picked" style={`left:${px(left[spot.col] - x)};top:${px(top[spot.row] - y)};width:${px(left[spot.col + spot.cols] - left[spot.col])};height:${px(top[spot.row + spot.rows] - top[spot.row])};`} />}
    </>
  );
}
