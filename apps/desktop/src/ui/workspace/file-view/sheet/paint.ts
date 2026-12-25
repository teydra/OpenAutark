// A cell's look as the page's style (24.12.2026), made once for every look and theme: thousands of cells share a few dozen.
// Only checked colours (#rrggbb), numbers and fixed words get into a style, never a text out of the file.
// Owns: fill, lines and letters of a cell as CSS. Never: where a cell stands (layout.ts, Cells.tsx).

import { fillOn, inkOn, lineOn, type Paper } from './colours.ts';
import { INDENT, SIDE } from './layout.ts';
import type { Look } from './model.ts';

export interface Dress {
  /** The ground; also white, which covers the thin lines between cells. Empty: the page shows through. */
  fill: string;
  lines: string;
  letters: string;
}

export interface Painter {
  dress(look: Look | undefined): Dress;
  /** The colour a number format gives, fitted to the cell's ground. */
  ink(ink: string, look: Look | undefined): string;
}

/** A length of the sheet on the screen: it grows with the text size and the zoom (--u, file-view-sheet.css). */
export const px = (length: number): string => `calc(${Math.round(length * 100) / 100}px * var(--u))`;

const PLAIN: Dress = { fill: '', lines: '', letters: '' };

export function painter(paper: Paper): Painter {
  const known = new Map<Look, Dress>();
  const inks = new Map<string, string>();
  return {
    dress(look) {
      if (!look) return PLAIN;
      let dress = known.get(look);
      if (!dress) { dress = dressOf(look, paper); known.set(look, dress); }
      return dress;
    },
    ink(ink, look) {
      const ground = fillOn(look?.fill, paper);
      const key = `${ink} ${ground}`;
      let css = inks.get(key);
      if (css === undefined) { const color = inkOn(ink, ground, paper); css = color ? `color:${color};` : ''; inks.set(key, css); }
      return css;
    },
  };
}

function dressOf(look: Look, paper: Paper): Dress {
  const ground = fillOn(look.fill, paper);
  let lines = '';
  for (const side of ['top', 'right', 'bottom', 'left'] as const) {
    const line = look[side];
    if (line) lines += `border-${side}:${line.width}px ${line.kind} ${lineOn(line.color, paper) ?? 'currentColor'};`;
  }
  let letters = '';
  const ink = inkOn(look.ink, ground, paper);
  if (ink) letters += `color:${ink};`;
  if (look.bold) letters += 'font-weight:700;';
  if (look.italic) letters += 'font-style:italic;';
  if (look.underline || look.strike) letters += `text-decoration:${look.underline ? 'underline ' : ''}${look.strike ? 'line-through' : ''};`;
  if (look.scale) letters += `font-size:${px(13 * look.scale)};`;
  if (look.align) letters += `text-align:${look.align};`;
  if (look.indent) letters += `padding-${look.align === 'right' ? 'right' : 'left'}:${px(SIDE + look.indent * INDENT)};`;
  if (look.wrap) letters += 'white-space:pre-wrap;overflow-wrap:anywhere;';
  if (look.turn) letters += 'writing-mode:vertical-rl;align-content:center;';
  if (look.valign) letters += look.valign === 'top' ? 'top:0;bottom:auto;' : 'top:50%;bottom:auto;';
  const moves = `${look.valign === 'middle' ? 'translateY(-50%) ' : ''}${look.turn === 'up' ? 'rotate(180deg)' : ''}`.trim();
  if (moves) letters += `transform:${moves};`;
  return { fill: look.fill ? `background:${ground ?? 'var(--surface)'};` : '', lines, letters };
}
