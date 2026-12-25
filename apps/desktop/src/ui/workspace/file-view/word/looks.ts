// From a document's look to a page's (24.12.2026). The model speaks in points for a sheet of paper; a phone is no sheet. So the
// document's most common text becomes the page's own text size, and every other size, indent and picture is a number in relation to
// it (custom properties, file-view-word.css): that sheet decides how much of the difference a narrow screen keeps.
// The page is white, as the paper was: a document's colours were chosen for that. Ink that would vanish on its ground – white text
// on paper, no colour of its own on a dark cell – gets one that can be read, because text must never go missing.
// Owns: those numbers and every check of a value that came out of a file. Never: lets a style value through that it did not build.

import { paragraphsOf, type Block, type Cell, type Edges, type FlowDocument, type Line, type Look, type Paragraph, type Row } from './model.ts';

export type Style = Record<string, string>;
/** The size and font most of the text has. */
export interface Usual { size: number; font?: string }

const WHITE = '#ffffff';
const INK = '#000000';
const isColour = (value: string | undefined): value is string => value !== undefined && /^#[0-9a-f]{6}$/.test(value);
const isLength = (value: number | undefined): value is number => typeof value === 'number' && Number.isFinite(value);
const between = (value: number, low: number, high: number): number => Math.min(Math.max(value, low), high);
const plain = (value: number): string => String(Math.round(value * 1_000) / 1_000);

/** How bright a colour is to the eye, 0 … 1 (WCAG). */
function brightness(colour: string): number {
  const [red, green, blue] = [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16) / 255).map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}
const contrast = (a: string, b: string): number => { const [low, high] = [brightness(a), brightness(b)].sort((one, two) => one - two); return (high + 0.05) / (low + 0.05); };

/** The ink text without a colour of its own has on `ground`: white on dark, as Word does it. */
const inkOn = (ground: string): string => (brightness(ground) < 0.2 ? WHITE : INK);
/** `colour` where it can be read on `ground`; undefined: the ground's own ink. */
export const readable = (colour: string | undefined, ground: string): string | undefined => (isColour(colour) && contrast(colour, ground) >= 1.5 ? colour : undefined);

/** The ground below a block, with the ink that belongs on it. */
export const groundOf = (own: string | undefined, below: string): string => (isColour(own) ? own : below);
export const groundStyle = (own: string | undefined): Style => (isColour(own) ? { backgroundColor: own, color: inkOn(own) } : {});

const SERIF = /times|georgia|garamond|cambria|palatino|bookman|century schoolbook|roman|minion|baskerville|didot|book antiqua|constantia|liberation serif|noto serif|playfair|merriweather/i;
const MONO = /courier|consolas|mono|typewriter|menlo/i;
/** The font by its name where the device has it, and its kind where not. */
export function fontOf(name: string | undefined): string | undefined {
  if (!name || !/^[\p{L}\p{N} _-]{1,60}$/u.test(name)) return undefined;
  return `"${name}", ${MONO.test(name) ? 'monospace' : SERIF.test(name) ? 'serif' : 'sans-serif'}`;
}

/** What most of `doc`'s letters look like. A long document is judged by its beginning. */
export function usualOf(doc: FlowDocument): Usual {
  const sizes = new Map<number, number>();
  const fonts = new Map<string, number>();
  let seen = 0;
  for (const { inlines } of paragraphsOf(doc.blocks)) {
    for (const inline of inlines) if (inline.kind === 'text') {
      const { size, font } = inline.look;
      const { length } = inline.text;
      if (isLength(size)) sizes.set(size, (sizes.get(size) ?? 0) + length);
      if (font) fonts.set(font, (fonts.get(font) ?? 0) + length);
      seen += length;
    }
    if (seen > 60_000) break;
  }
  const most = <T>(counts: Map<T, number>): T | undefined => { let best: T | undefined; let top = 0; for (const [key, count] of counts) if (count > top) { best = key; top = count; } return best; };
  return { size: between(most(sizes) ?? 11, 7, 18), font: most(fonts) };
}

/** Size and font every letter of a paragraph shares: they belong on the paragraph, so its lines get the right height. */
export function commonLook(one: Paragraph): Look {
  let size: number | undefined;
  let font: string | undefined;
  let first = true;
  for (const inline of one.inlines) {
    if (inline.kind !== 'text' || !inline.text.trim()) continue;
    if (first) ({ size, font } = inline.look);
    else { if (inline.look.size !== size) size = undefined; if (inline.look.font !== font) font = undefined; }
    first = false;
  }
  return { size, font };
}

/** Size and font where they differ from what is around them. */
export function sizeStyle(look: Look, around: { size?: number; font?: string }, usual: Usual): Style {
  const style: Style = {};
  if (isLength(look.size) && look.size > 0 && look.size !== around.size) style['--word-k'] = plain(between(look.size / usual.size, 0.4, 12));
  const font = look.font !== around.font ? fontOf(look.font) : undefined;
  if (font) style.fontFamily = font;
  return style;
}

/** A run's look. `ground`: what it stands on. */
export function runStyle(look: Look, around: { size?: number; font?: string }, usual: Usual, ground: string): Style {
  const style = sizeStyle(look.raise ? { font: look.font } : look, around, usual);
  const own = isColour(look.ground) ? look.ground : undefined;
  const colour = readable(look.colour, own ?? ground);
  if (own) { style.backgroundColor = own; style.color = colour ?? inkOn(own); } else if (colour) style.color = colour;
  if (look.bold) style.fontWeight = '700';
  if (look.italic) style.fontStyle = 'italic';
  if (look.underline || look.strike) style.textDecorationLine = [look.underline && 'underline', look.strike && 'line-through'].filter(Boolean).join(' ');
  if (look.caps === 'all') style.textTransform = 'uppercase';
  if (look.caps === 'small') style.fontVariantCaps = 'small-caps';
  return style;
}

const lineOf = (line: Line): string => `${plain(between(line.width * 1.33, line.style === 'double' ? 3 : 1, 6))}px ${['dashed', 'dotted', 'double'].includes(line.style) ? line.style : 'solid'} ${isColour(line.colour) ? line.colour : INK}`;
export function edgeStyle(edges: Edges | undefined): Style {
  const style: Style = {};
  for (const [side, name] of [['top', 'borderTop'], ['right', 'borderRight'], ['bottom', 'borderBottom'], ['left', 'borderLeft']] as const) {
    const line = edges?.[side];
    if (line && isLength(line.width)) style[name] = lineOf(line);
  }
  return style;
}

/** Numbers the style sheet turns into lengths; what is as usual is left out. */
function numbers(style: Style, names: Record<string, number | undefined>, low: number, high: number): void {
  for (const [name, value] of Object.entries(names)) if (isLength(value) && value !== 0) style[`--word-${name}`] = plain(between(value, low, high));
}

/** A paragraph's distances, ground and lines. `joined`: the next one stands on the same ground, so no gap of paper may show between. */
export function paragraphStyle(one: Paragraph, joined: boolean): Style {
  const style: Style = { ...groundStyle(one.ground), ...edgeStyle(one.edges) };
  numbers(style, { in: one.indent, end: one.indentEnd }, 0, 500);
  numbers(style, { first: one.first }, -200, 200);
  numbers(style, { before: one.before }, 0, 80);
  numbers(style, joined ? { pad: one.after } : { after: one.after }, 0, 80);
  if (isLength(one.lines) && one.lines !== 1) style['--word-lines'] = plain(between(one.lines, 0.9, 3));
  return style;
}

/** A length on the page out of points. */
export const points = (value: number): string => `calc(var(--word-pt) * ${plain(between(value, 1, 3_000))})`;

export const cellStyle = (cell: Cell): Style => ({ ...groundStyle(cell.ground), ...edgeStyle(cell.edges), ...(cell.stand ? { verticalAlign: cell.stand } : {}) });

export { WHITE as PAPER };

/** How much work it is to draw: paragraphs, also those in tables and boxes. A very long one counts as several. */
export function weightOf(block: Block): number {
  if (block.kind === 'table') { let sum = 1; for (const row of block.rows) for (const cell of row.cells) for (const inner of cell.blocks) sum += weightOf(inner); return sum; }
  if (block.kind === 'box') return 1 + block.blocks.reduce((sum, inner) => sum + weightOf(inner), 0);
  if (block.kind === 'page') return 1;
  const letters = block.inlines.reduce((sum, inline) => sum + (inline.kind === 'text' ? inline.text.length : 0), 0);
  return Math.max(1, Math.ceil(letters / 1_000), Math.ceil(block.inlines.length / 20));
}

/**
 * Whether a table only sets text side by side, as a CV's two columns do: no lines, and cells full of text. On a narrow screen such
 * cells stand one below the other, which reads far better than two columns of three words each.
 */
export function isLayout(rows: { cells: Cell[] }[]): boolean {
  let full = false;
  for (const { cells } of rows) {
    if (cells.length > 4) return false;
    for (const cell of cells) {
      if (cell.down > 1 || Object.values(cell.edges ?? {}).some((line: Line | undefined) => line && line.colour !== WHITE)) return false;
      if (cells.length < 2 || full) continue;
      let length = 0;
      for (const one of paragraphsOf(cell.blocks)) for (const inline of one.inlines) length += inline.kind === 'text' ? inline.text.length : 0;
      full = cell.blocks.length > 5 || length > 160;
    }
  }
  return full;
}

/**
 * How many rows stand in the table's head: its first rows named as headers, as far as none of their cells reaches below them. A page
 * cuts a cell off where the head ends, and the row below would slide under the wrong headings.
 */
export function headRows(rows: Row[]): number {
  let head = 0;
  let reach = 0;
  for (const [index, { cells, header }] of rows.entries()) {
    if (!header) return head;
    for (const cell of cells) reach = Math.max(reach, index + cell.down);
    if (reach <= index + 1) head = index + 1;
  }
  return 0; // rows that are all headers are a table without one
}
