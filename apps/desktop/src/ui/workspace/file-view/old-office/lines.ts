// The lines around the cells of an old Word table. A row names six for all its cells: four at the rim of the table, one between the
// rows, one between the cells. A cell may name its own or take one away. A page needs them for more than looks: it takes a table
// without lines for text set side by side and puts its cells one below the other on a phone, where an amount parts from its heading.
// Owns: reading those lines, and which of them a cell shows. Never: where a cell stands.

import type { Edges, Line } from '../word/model.ts';
import { u32, type Bytes } from './binary.ts';

/** Null: taken away on purpose. Undefined: nothing said. */
type Said = Line | null | undefined;
const SIDES = ['top', 'left', 'bottom', 'right'] as const;
type Side = (typeof SIDES)[number];
/** What a cell says about its own lines. */
export type Own = Partial<Record<Side, Line | null>>;
/** What a row says for all its cells; `across` stands between rows, `between` between cells. */
export type Around = Partial<Record<Side | 'across' | 'between', Line | null>>;

const COLOURS = ['000000', '000000', '0000ff', '00ffff', '00ff00', 'ff00ff', 'ff0000', 'ffff00', 'ffffff', '000080', '008080', '008000', '800080', '800000', '808000', '808080', 'c0c0c0'];
const hex = (one: number): string => one.toString(16).padStart(2, '0');

/** One line. The old form has 4 bytes and a colour out of a list, the newer one 8 with the colour itself in front. */
function lineAt(value: Bytes, at: number, size: 4 | 8): Said {
  if (at + size > value.length) return undefined;
  const tail = at + size - 4;
  if (u32(value, tail) === 0xffffffff) return null;
  const [thick, kind, ico] = value.subarray(tail, tail + 3);
  if (!kind || kind > 0x1b) return undefined;
  const width = Math.min(6, Math.max(0.5, thick / 8));
  const colour = size === 4 ? COLOURS[ico] ?? COLOURS[0] : value[at + 3] ? COLOURS[0] : hex(value[at]) + hex(value[at + 1]) + hex(value[at + 2]);
  const style = kind === 3 ? 'double' : kind === 6 ? 'dotted' : [7, 8, 9, 0x16, 0x17].includes(kind) ? 'dashed' : 'solid';
  return { width: kind === 3 ? Math.max(2.25, width) : width, colour: `#${colour}`, style };
}

export function aroundOf(value: Bytes, size: 4 | 8): Around {
  const out: Around = {};
  for (const [i, side] of [...SIDES, 'across', 'between'].entries()) out[side as keyof Around] = lineAt(value, 1 + size * i, size);
  return out;
}

/** The four lines a cell has where the row lists its cells. */
export function ownOf(value: Bytes, at: number): Own {
  const out: Own = {};
  for (const [i, side] of SIDES.entries()) out[side] = lineAt(value, at + 4 * i, 4);
  return out;
}

/** One line for some sides of some cells: the first and the last of them, the sides as bits, the line. */
export function draw(cells: { own: Own }[], value: Bytes, size: 4 | 8): void {
  const line = lineAt(value, 4, size);
  if (line === undefined) return;
  for (const { own } of cells) for (const [i, side] of SIDES.entries()) if (value[3] >> i & 1) own[side] = line;
}

/** The lines a cell shows. `rim`: the sides on which it stands at the edge of the table. */
export function edgesOf(own: Own, around: Around, rim: Record<Side, boolean>): Edges | undefined {
  const out: Edges = {};
  for (const side of SIDES) {
    const under = rim[side] ? around[side] : around[side === 'top' || side === 'bottom' ? 'across' : 'between'];
    const line = own[side] === undefined ? under : own[side];
    if (line) out[side] = line;
  }
  return Object.keys(out).length ? out : undefined;
}
