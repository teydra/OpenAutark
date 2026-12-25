// What one element of properties says about a run of text, a paragraph, a border – nothing more: an absent value stays absent, so
// that styles can be laid over each other (styles.ts) before anything is decided.
// Owns: reading w:rPr, w:pPr, w:shd and borders into plain values, and laying one over another. Never: follows a style.

import { hexColour, type Edges, type Line, type Look } from '../model.ts';
import { at, elems, isOn, kid, points, val, type Elem } from './xml-tree.ts';
import type { Theme } from './theme.ts';

/** Switches of which a paragraph style and a character style cancel each other out: a "strong" word in a bold heading stands out as plain. */
export const SWITCHES = ['bold', 'italic', 'boldRtl', 'italicRtl', 'caps', 'small', 'strike', 'hidden'] as const;
type Switch = (typeof SWITCHES)[number];

export interface RunProps extends Partial<Record<Switch, boolean>> {
  underline?: boolean;
  /** 'auto' puts the usual ink back over a style's colour. */
  colour?: string;
  ground?: string;
  size?: number;
  sizeRtl?: number;
  font?: string;
  raise?: 'super' | 'sub' | 'none';
  rtl?: boolean;
}

export interface ParaProps {
  align?: 'start' | 'center' | 'end' | 'justify';
  rtl?: boolean;
  start?: number;
  end?: number;
  first?: number;
  before?: number;
  after?: number;
  lines?: number;
  /** No room between neighbours of the same style. */
  close?: boolean;
  outline?: number;
  ground?: string;
  edges?: Edges;
  /** List: its id ('0' takes a style's list away) and level. */
  list?: string;
  depth?: number;
  /** How many tab stops push text to the middle or the far side. */
  far?: number;
  newPage?: boolean;
}

/** `over` laid on `under`: what it says wins, what it leaves open shows through. */
export function lay<T extends object>(under: T, over: T): T {
  const out = { ...under };
  for (const key of Object.keys(over) as (keyof T)[]) if (over[key] !== undefined) out[key] = over[key];
  return out;
}

const MARKER: Record<string, string> = {
  black: '#000000', blue: '#0000ff', cyan: '#00ffff', green: '#00ff00', magenta: '#ff00ff', red: '#ff0000', yellow: '#ffff00', white: '#ffffff',
  darkBlue: '#000080', darkCyan: '#008080', darkGreen: '#008000', darkMagenta: '#800080', darkRed: '#800000', darkYellow: '#808000', darkGray: '#808080', lightGray: '#c0c0c0',
};

/** The colour of a shading element; a pattern ("pct25") is mixed from its two colours. 'none' clears what a style shades. */
export function shading(shd: Elem | undefined, theme: Theme): string | undefined {
  if (!shd) return undefined;
  const pattern = at(shd, 'w:val') ?? 'clear';
  const fill = theme.colour(at(shd, 'w:fill'), at(shd, 'w:themeFill'), at(shd, 'w:themeFillTint'), at(shd, 'w:themeFillShade'));
  const ink = theme.colour(at(shd, 'w:color'), at(shd, 'w:themeColor'), at(shd, 'w:themeTint'), at(shd, 'w:themeShade'));
  if (pattern === 'solid') return ink ?? '#000000';
  const share = /^pct(\d{1,2})$/.exec(pattern)?.[1];
  if (share) return mix(fill ?? '#ffffff', ink ?? '#000000', Number(share) / 100);
  return fill ?? 'none';
}

function mix(from: string, to: string, share: number): string {
  const part = (colour: string, index: number) => parseInt(colour.slice(1 + index * 2, 3 + index * 2), 16);
  return `#${[0, 1, 2].map((index) => Math.round(part(from, index) + (part(to, index) - part(from, index)) * share).toString(16).padStart(2, '0')).join('')}`;
}

export function runProps(rPr: Elem | undefined, theme: Theme): RunProps {
  const out: RunProps = {};
  for (const one of elems(rPr)) {
    const value = at(one, 'w:val');
    switch (one.name) {
      case 'w:b': out.bold = isOn(value); break;
      case 'w:bCs': out.boldRtl = isOn(value); break;
      case 'w:i': out.italic = isOn(value); break;
      case 'w:iCs': out.italicRtl = isOn(value); break;
      case 'w:caps': out.caps = isOn(value); break;
      case 'w:smallCaps': out.small = isOn(value); break;
      case 'w:strike': case 'w:dstrike': out.strike = isOn(value) || (out.strike ?? false); break;
      case 'w:vanish': out.hidden = isOn(value); break;
      case 'w:u': out.underline = value !== undefined && value !== 'none'; break;
      case 'w:color': out.colour = theme.colour(value, at(one, 'w:themeColor'), at(one, 'w:themeTint'), at(one, 'w:themeShade')) ?? 'auto'; break;
      case 'w:highlight': out.ground = MARKER[value ?? ''] ?? 'none'; break;
      case 'w:shd': if (!kid(rPr, 'w:highlight')) out.ground = shading(one, theme); break;
      case 'w:sz': out.size = points(value, 2); break;
      case 'w:szCs': out.sizeRtl = points(value, 2); break;
      case 'w:vertAlign': out.raise = value === 'superscript' ? 'super' : value === 'subscript' ? 'sub' : 'none'; break;
      case 'w:rtl': out.rtl = isOn(value); break;
      case 'w:rFonts': out.font = theme.font(at(one, 'w:asciiTheme') ?? at(one, 'w:hAnsiTheme')) ?? at(one, 'w:ascii') ?? at(one, 'w:hAnsi') ?? at(one, 'w:cs'); break;
    }
  }
  return out;
}

const ALIGN: Record<string, ParaProps['align']> = { left: 'start', start: 'start', right: 'end', end: 'end', center: 'center', both: 'justify', distribute: 'justify', thaiDistribute: 'justify' };

export function paraProps(pPr: Elem | undefined, theme: Theme): ParaProps {
  const out: ParaProps = {};
  for (const one of elems(pPr)) {
    switch (one.name) {
      case 'w:jc': out.align = ALIGN[at(one, 'w:val') ?? '']; break;
      case 'w:bidi': out.rtl = isOn(at(one, 'w:val')); break;
      case 'w:ind': {
        out.start = points(at(one, 'w:start') ?? at(one, 'w:left'));
        out.end = points(at(one, 'w:end') ?? at(one, 'w:right'));
        const hanging = points(at(one, 'w:hanging'));
        out.first = hanging === undefined ? points(at(one, 'w:firstLine')) : -hanging;
        break;
      }
      case 'w:spacing': {
        const auto = (name: string) => at(one, name) !== undefined && isOn(at(one, name));
        out.before = auto('w:beforeAutospacing') ? 14 : points(at(one, 'w:before'));
        out.after = auto('w:afterAutospacing') ? 14 : points(at(one, 'w:after'));
        const line = points(at(one, 'w:line'), 240);
        if (line !== undefined && line > 0 && (at(one, 'w:lineRule') ?? 'auto') === 'auto') out.lines = line;
        break;
      }
      case 'w:contextualSpacing': out.close = isOn(at(one, 'w:val')); break;
      case 'w:outlineLvl': { const level = Number(at(one, 'w:val')); if (level >= 0 && level <= 9) out.outline = level; break; }
      case 'w:shd': out.ground = shading(one, theme); break;
      case 'w:pBdr': out.edges = edges(one, theme); break;
      case 'w:pageBreakBefore': out.newPage = isOn(at(one, 'w:val')); break;
      case 'w:tabs': { let far = 0; for (const tab of elems(one, 'w:tab')) if (/^(?:right|end|center)$/.test(at(tab, 'w:val') ?? '')) far++; if (far) out.far = far; break; }
      case 'w:numPr': {
        out.list = val(one, 'w:numId');
        const depth = Number(val(one, 'w:ilvl') ?? NaN);
        if (depth >= 0 && depth <= 8) out.depth = depth;
        break;
      }
    }
  }
  return out;
}

const SIDES: Record<string, keyof AllEdges> = { 'w:top': 'top', 'w:bottom': 'bottom', 'w:left': 'left', 'w:start': 'left', 'w:right': 'right', 'w:end': 'right', 'w:insideH': 'across', 'w:insideV': 'between' };
/** A table's lines: the four outer ones, `across` between rows, `between` columns. A null line was taken away on purpose. */
export interface AllEdges { top?: Line | null; right?: Line | null; bottom?: Line | null; left?: Line | null; across?: Line | null; between?: Line | null }

export function allEdges(of: Elem | undefined, theme: Theme): AllEdges {
  const out: AllEdges = {};
  for (const one of elems(of)) { const side = SIDES[one.name]; if (side) out[side] = line(one, theme); }
  return out;
}

function line(one: Elem, theme: Theme): Line | null {
  const kind = at(one, 'w:val') ?? 'nil';
  if (kind === 'nil' || kind === 'none') return null;
  const width = Math.min(6, Math.max(0.5, points(at(one, 'w:sz'), 8) ?? 0.5));
  const colour = theme.colour(at(one, 'w:color'), at(one, 'w:themeColor'), at(one, 'w:themeTint'), at(one, 'w:themeShade')) ?? '#000000';
  return { width: kind === 'double' ? Math.max(2.25, width) : width, colour, style: kind === 'double' ? 'double' : /dot/i.test(kind) && !/dash/i.test(kind) ? 'dotted' : /dash/i.test(kind) ? 'dashed' : 'solid' };
}

export function edges(of: Elem | undefined, theme: Theme): Edges | undefined {
  const { top, right, bottom, left } = allEdges(of, theme);
  const out: Edges = {};
  if (top) out.top = top;
  if (right) out.right = right;
  if (bottom) out.bottom = bottom;
  if (left) out.left = left;
  return Object.keys(out).length ? out : undefined;
}

/** The finished look of a run: text written from right to left has its own size, bold and italic. */
export function lookOf(props: RunProps): Look {
  const out: Look = {};
  const { bold, italic, size } = props.rtl ? { bold: props.boldRtl, italic: props.italicRtl, size: props.sizeRtl ?? props.size } : props;
  if (bold) out.bold = true;
  if (italic) out.italic = true;
  if (props.underline) out.underline = true;
  if (props.strike) out.strike = true;
  const colour = hexColour(props.colour);
  if (colour) out.colour = colour;
  const ground = hexColour(props.ground);
  if (ground) out.ground = ground;
  if (size !== undefined && size >= 1 && size <= 400) out.size = size;
  if (props.font) out.font = props.font;
  if (props.raise === 'super' || props.raise === 'sub') out.raise = props.raise;
  if (props.caps) out.caps = 'all'; else if (props.small) out.caps = 'small';
  return out;
}

/** Whether the paragraph's own mark was deleted in a tracked change: it then runs on into the next one. */
export const joinsNext = (pPr: Elem | undefined): boolean => { const mark = kid(pPr, 'w:rPr'); return kid(mark, 'w:del') !== undefined || kid(mark, 'w:moveFrom') !== undefined; };
