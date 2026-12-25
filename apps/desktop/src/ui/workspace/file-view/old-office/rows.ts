// An old Word table has no columns: each row says for itself where its cells begin and end, in twips (1/20 point). A cell that is as
// wide as two of the row above is a merged one, and nothing else says so. So all edges of a table together make its columns, and each
// cell takes those between its own two edges. Without that an amount slides under the wrong heading.
// Owns: the shape of a row, and laying the rows of a table on common columns. Never: reads a cell's words or a line around it.

import { WORD_LIMITS, type Block, type Cell, type Row, type Table } from '../word/model.ts';
import { i16, u16, type Bytes } from './binary.ts';
import { spend, type Entries, type Far } from './entries.ts';
import { aroundOf, draw, edgesOf, ownOf, type Around, type Own } from './lines.ts';

interface Place { width: number; /** It belongs to the cell before it. */ joined: boolean; /** 1: the cell above goes on here. 3: the first of such cells. */ down: number; own: Own }
export interface Shape { start: number; places: Place[]; header: boolean; rtl: boolean; around: Around }

/** Word's own limit for a row. */
const MOST = 63;
/** A new cell with its place and its lines costs so many times what an entry does. */
const WORK = 8;
/** Edges this close (1 point) are meant to be one: rows set by hand or by another program differ by a hair. */
const CLOSE = 20;

/** How the row stands that this mark ends. Null: the file says it, but not in a way that can be read. Undefined: it says nothing. */
export function shapeOf({ found, torn }: Entries, far: Far): Shape | null | undefined {
  if (torn) return null;
  let left = 0;
  let gap = 0;
  let start: number | undefined;
  let header = false;
  let rtl = false;
  let older: Bytes | undefined; // read once at the end: a file can say it thousands of times
  let newer: Bytes | undefined;
  let places: Place[] = [];
  const range = (value: number) => {
    const some = places.slice(value & 255, value >> 8);
    spend(far, some.length);
    return some;
  };
  for (const [code, value] of found) {
    switch (code) {
      case 0x9601: left = i16(value, 0); start = undefined; break;
      case 0x9602: gap = i16(value, 0); break;
      case 0x3404: header = value[0] === 1; break;
      case 0x560b: case 0x5664: rtl ||= u16(value, 0) === 1; break;
      case 0xd605: older = value; break;
      case 0xd613: newer = value; break;
      case 0xd608: {
        const count = value[2] ?? 0;
        const kinds = 3 + 2 * (count + 1);
        if (count > MOST || kinds > value.length) return null;
        spend(far, WORK * count);
        start = i16(value, 3);
        places = [];
        for (let i = 0; i < count; i++) {
          const width = i16(value, 5 + 2 * i) - i16(value, 3 + 2 * i);
          const bits = kinds + 20 * i + 2 <= value.length ? u16(value, kinds + 20 * i) : 0;
          places.push({ width, joined: (bits & 3) === 1, down: bits >> 5 & 3, own: ownOf(value, kinds + 20 * i + 4) });
        }
        break;
      }
      case 0x7621: { // new cells, all of one width
        const [first, count] = value;
        if (first > places.length || places.length + count > MOST) return null;
        spend(far, WORK * count);
        places.splice(first, 0, ...Array.from({ length: count }, () => ({ width: u16(value, 2), joined: false, down: 0, own: {} })));
        break;
      }
      case 0x5622: places.splice(value[0], Math.max(0, value[1] - value[0])); break;
      case 0x7623: for (const place of range(u16(value, 0))) place.width = u16(value, 2); break;
      case 0x5624: range(u16(value, 0)).forEach((place, i) => { place.joined = i > 0; }); break;
      case 0x5625: for (const place of range(u16(value, 0))) place.joined = false; break;
      case 0xd62b: if (value.length > 2 && places[value[1]]) places[value[1]].down = value[2]; break;
      case 0xd620: if (value.length > 4) draw(range(u16(value, 1)), value, 4); break;
      case 0xd62f: if (value.length > 4) draw(range(u16(value, 1)), value, 8); break;
    }
  }
  if (!places.length) return undefined;
  if (places.some((place) => place.width < 0)) return null;
  return { start: start ?? left - gap, places, header, rtl, around: newer ? aroundOf(newer, 8) : older ? aroundOf(older, 4) : {} };
}

/** A table while its rows are read. `shapes` has one for each of its rows. */
export class Draft {
  readonly table: Table = { kind: 'table', widths: [], rows: [] };
  private readonly shapes: (Shape | null | undefined)[] = [];
  /** In order, so that laying them anew costs one pass. */
  private edges = new Set<number>();
  private narrowest = Infinity;

  /** Whether the row still fits: past the most columns a page draws, a new table begins. */
  takes(shape: Shape | null | undefined): boolean {
    if (!shape || !this.shapes.length) return true;
    const own = bounds(shape).filter((edge) => !this.edges.has(edge));
    const narrowest = Math.min(this.narrowest, narrow(shape));
    if (!own.length && narrowest === this.narrowest) return true;
    return linesOf([...this.edges, ...own], narrowest).length - 1 <= WORD_LIMITS.columns;
  }

  add(row: Row, shape: Shape | null | undefined): void {
    this.table.rows.push(row);
    this.shapes.push(shape);
    if (!shape) return;
    const own = bounds(shape).filter((edge) => !this.edges.has(edge));
    if (own.length) this.edges = new Set([...this.edges, ...own].sort((a, b) => a - b));
    this.narrowest = Math.min(this.narrowest, narrow(shape));
  }

  /** Lays the rows on common columns. False: a row does not say how it stands, so its words stand one below the other. */
  settle(): boolean {
    const { table, shapes } = this;
    const { rows } = table;
    if (!shapes.every((shape, i) => shape && fits(shape, rows[i].cells))) {
      if (shapes.every((shape) => shape === undefined) && rows.every((row) => row.cells.length === rows[0].cells.length)) return true;
      // no column is certain here, and an amount under the wrong heading is worse than none
      for (const row of rows) row.cells = [{ blocks: row.cells.flatMap(({ blocks }) => (hasWords(blocks) ? blocks : [])), across: 1, down: 1 }];
      return false;
    }
    const lines = linesOf([...this.edges], this.narrowest);
    const column = columnOf(lines);
    let above: Stand[] = [];
    const firsts = new Map<Stand, number>();
    for (const [i, shape] of (shapes as Shape[]).entries()) {
      above = stand(rows[i], shape, column, above);
      for (const one of above) if (!firsts.has(one)) firsts.set(one, i);
    }
    for (const [{ cell, own, left, right }, i] of firsts) {
      const end = i + cell.down;
      const edges = edgesOf(own, { ...shapes[i]!.around, bottom: shapes[end - 1]!.around.bottom }, { top: !i, bottom: end === rows.length, left, right });
      if (edges) cell.edges = edges;
    }
    const next = shapes.findIndex((shape) => !shape!.header);
    const head = rows.slice(0, next < 0 ? rows.length : next);
    // a page keeps the heading rows apart: a cell that goes on below them would end there, and the cells beside it would slide
    if (head.every((row, i) => row.cells.every((cell) => i + cell.down <= head.length))) for (const row of head) row.header = true;
    table.widths = lines.slice(1).map((line, i) => (line - lines[i]) / 20);
    if ((shapes[0] as Shape).rtl) table.rtl = true;
    return true;
  }
}

/** Whether every cell has its place. One with words but no width would be lost, unless it belongs to a cell before it. */
function fits({ places }: Shape, cells: Cell[]): boolean {
  let solid = false;
  return places.length === cells.length && places.every(({ width, joined }, i) => {
    const kept = width > 0 || (joined && solid) || !hasWords(cells[i].blocks);
    solid ||= width > 0;
    return kept;
  });
}

interface Stand { column: number; cell: Cell; down: number; own: Own; /** First or last of its row. */ left: boolean; right: boolean }

/** Gives each cell of the row its columns and takes out those that belong to the cell before or above. Their words, if any, go there too. */
function stand(row: Row, shape: Shape, column: (edge: number) => number, above: Stand[]): Stand[] {
  const stands: Stand[] = [];
  let edge = shape.start;
  shape.places.forEach((place, i) => {
    const cell = row.cells[i];
    const from = column(edge);
    edge += place.width;
    const across = column(edge) - from;
    const before = stands.at(-1);
    if (place.joined && before) {
      before.cell.across += across;
      if (place.own.right !== undefined) before.own.right = place.own.right;
      move(cell, before.cell);
    } else if (across) stands.push({ column: from, cell: { ...cell, across }, down: place.down, own: place.own, left: !stands.length, right: false });
  });
  if (stands.length) stands.at(-1)!.right = true;
  const first = stands[0]?.column ?? 0;
  row.cells = first ? [{ blocks: [], across: first, down: 1 }] : [];
  return stands.map((one) => {
    const over = one.down === 1 && above.find(({ column: from, cell, down }) => from === one.column && cell.across === one.cell.across && down);
    if (!over) { row.cells.push(one.cell); return one; }
    over.cell.down++;
    if (one.own.bottom !== undefined) over.own.bottom = one.own.bottom;
    move(one.cell, over.cell);
    return over;
  });
}

const hasWords = (blocks: Block[]): boolean => blocks.some((block) => block.kind !== 'paragraph' || block.inlines.length > 0);
function move(from: Cell, to: Cell): void { if (hasWords(from.blocks)) for (const block of from.blocks) to.blocks.push(block); }

function bounds({ start, places }: Shape): number[] {
  const edges = [start];
  for (const { width } of places) edges.push(edges.at(-1)! + width);
  return edges;
}

/** How narrow its narrowest cell is; wider than CLOSE makes no difference. */
const narrow = ({ places }: Shape): number => Math.min(CLOSE + 1, ...places.map(({ width }) => width || Infinity));

/** The lines between the columns. Two edges of the same row never become one: that would swallow a cell. */
function linesOf(edges: number[], narrowest: number): number[] {
  const close = Math.min(CLOSE, narrowest - 1);
  const lines: number[] = [];
  for (const edge of edges.sort((a, b) => a - b)) if (!lines.length || edge - lines.at(-1)! > close) lines.push(edge);
  return lines;
}

const columnOf = (lines: number[]) => (edge: number): number => {
  let lo = 0;
  for (let hi = lines.length; hi - lo > 1;) { const mid = (lo + hi) >> 1; if (lines[mid] <= edge) lo = mid; else hi = mid; }
  return lo;
};
