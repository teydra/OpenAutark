// How the cells of an OpenDocument table look (24.12.2026). A style says only what differs from its parent, so each is put
// together from the oldest down, once, and all its cells share one Look.
// Owns: the styles of content.xml and styles.xml, and lengths with a unit. Never: a cell's text.

import { attr, xmlTokens } from '../../../../shared/files/xml-scan.ts';
import { colour } from './colours.ts';
import type { Line, Look } from './model.ts';

type Side = 'top' | 'right' | 'bottom' | 'left';
type Own = Omit<Look, Side | 'scale' | 'indent'> & { size?: number; share?: number; indent?: number; format?: string; byValue?: boolean } & { [side in Side]?: Line | null };

interface Style { parent?: string; own: Own; width?: number; height?: number; fixed?: boolean; hidden?: boolean }

export interface OdsStyles {
  look(name: string | undefined): Look | undefined;
  /** The colour a cell's number format gives this value. */
  ink(name: string | undefined, value: number): string | undefined;
  of(family: 'table' | 'table-column' | 'table-row', name: string | undefined): Style | undefined;
}

const UNITS: Record<string, number> = { px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4 };
/** "2.258cm" in CSS pixels. */
export function lengthOf(text: string | undefined): number | undefined {
  const [, value, unit] = /^(-?[\d.]+)(px|pt|pc|in|cm|mm)$/.exec(text?.trim() ?? '') ?? [];
  const pixels = Number(value) * UNITS[unit];
  return value && Number.isFinite(pixels) ? pixels : undefined;
}

/** "0.74pt solid #000000"; null for "none", which takes a parent's line away. */
function lineOf(text: string): Line | null {
  const width = lengthOf(text.split(' ').find((word) => /^[\d.]/.test(word)));
  if (!width || /\b(none|hidden)\b/.test(text)) return null;
  const color = colour(/#[0-9a-f]{6}/i.exec(text)?.[0]);
  const kind = /double/.test(text) ? 'double' : /dotted/.test(text) ? 'dotted' : /dash/.test(text) ? 'dashed' : 'solid';
  return { width: kind === 'double' || width > 3 ? 3 : width > 1.7 ? 2 : 1, kind, ...(color ? { color } : {}) };
}

export function readOdsStyles(parts: (string | undefined)[]): OdsStyles {
  const styles = new Map<string, Style>();
  const inks = new Map<string, { ink?: string; maps: { test: string; name: string }[] }>();
  let style: Style | undefined;
  let format: { ink?: string; maps: { test: string; name: string }[] } | undefined;
  for (const xml of parts) {
    style = undefined;
    for (const token of xmlTokens(xml ?? '')) {
      if (token.kind === 'text') continue;
      const { name } = token;
      if (token.kind === 'close') {
        if (name === 'style:style' || name === 'style:default-style') style = undefined;
        else if (name.startsWith('number:') && name.endsWith('-style')) format = undefined;
        else if (name === 'office:automatic-styles' && xml === parts[parts.length - 1]) break; // what follows are the cells
        continue;
      }
      const { attrs } = token;
      if (name === 'style:style' || name === 'style:default-style') {
        const family = attr(attrs, 'style:family') ?? '';
        style = { own: {}, parent: attr(attrs, 'style:parent-style-name') };
        const data = attr(attrs, 'style:data-style-name');
        if (data) style.own.format = data;
        styles.set(`${family} ${name === 'style:style' ? attr(attrs, 'style:name') : ''}`, style);
        if (token.empty) style = undefined;
      } else if (name.startsWith('number:') && name.endsWith('-style')) {
        format = { maps: [] };
        inks.set(attr(attrs, 'style:name') ?? '', format);
      } else if (format) {
        if (name === 'style:text-properties') format.ink = colour(attr(attrs, 'fo:color'));
        else if (name === 'style:map') format.maps.push({ test: attr(attrs, 'style:condition') ?? '', name: attr(attrs, 'style:apply-style-name') ?? '' });
      } else if (style) fill(style, name, attrs);
    }
  }

  const base = styles.get('table-cell ')?.own;
  const size = styles.get('table-cell Default')?.own.size ?? base?.size ?? 10;
  const whole = new Map<string, Own>();
  const ownOf = (name: string, depth = 0): Own => {
    const known = whole.get(name);
    if (known) return known;
    const made = styles.get(`table-cell ${name}`);
    const above = made?.parent && made.parent !== name && depth < 20 ? ownOf(made.parent, depth + 1) : base ?? {};
    const own = { ...above, ...made?.own };
    if (made?.own.share) own.size = (above.size ?? size) * made.own.share;
    whole.set(name, own);
    return own;
  };
  const looks = new Map<string, Look | undefined>();
  return {
    look(name = 'Default') {
      if (!looks.has(name)) looks.set(name, lookOf(ownOf(name), size));
      return looks.get(name);
    },
    ink(name = 'Default', value) {
      const named = inks.get(ownOf(name).format ?? '');
      const other = named?.maps.find(({ test }) => meets(test, value));
      return other ? inks.get(other.name)?.ink : named?.ink;
    },
    of: (family, name) => styles.get(`${family} ${name ?? ''}`),
  };
}

function fill(style: Style, name: string, attrs: string): void {
  const { own } = style;
  const get = (key: string) => attr(attrs, key);
  switch (name) {
    case 'style:table-cell-properties': {
      const ground = get('fo:background-color');
      if (ground) own.fill = colour(ground); // "transparent" takes a parent's fill away
      const all = get('fo:border');
      for (const side of ['top', 'right', 'bottom', 'left'] as const) {
        const line = get(`fo:border-${side}`) ?? all;
        if (line) own[side] = lineOf(line);
      }
      const down = get('style:vertical-align');
      if (down) own.valign = down === 'top' || down === 'middle' ? down : undefined;
      const wrap = get('fo:wrap-option');
      if (wrap) own.wrap = wrap === 'wrap';
      const angle = Number(get('style:rotation-angle') ?? 0);
      if (angle) own.turn = angle > 45 && angle < 135 ? 'up' : angle > 225 && angle < 315 ? 'down' : undefined;
      const source = get('style:text-align-source');
      if (source) own.byValue = source === 'value-type';
      break;
    }
    case 'style:paragraph-properties': {
      const across = get('fo:text-align');
      if (across) own.align = across === 'center' ? 'center' : across === 'end' || across === 'right' ? 'right' : 'left';
      const indent = lengthOf(get('fo:margin-left'));
      if (indent !== undefined) own.indent = Math.min(15, Math.round(indent / 9));
      break;
    }
    case 'style:text-properties': {
      const ink = get('fo:color');
      if (ink) own.ink = colour(ink);
      if (get('style:use-window-font-color') === 'true') own.ink = undefined;
      const weight = get('fo:font-weight');
      if (weight) own.bold = weight === 'bold' || Number(weight) >= 600;
      const slant = get('fo:font-style');
      if (slant) own.italic = slant !== 'normal';
      const under = get('style:text-underline-style');
      if (under) own.underline = under !== 'none';
      const through = get('style:text-line-through-style') ?? get('style:text-line-through-type');
      if (through) own.strike = through !== 'none';
      const size = get('fo:font-size');
      if (size?.endsWith('%')) own.share = Number(size.slice(0, -1)) / 100 || undefined;
      else if (size) own.size = (lengthOf(size) ?? 0) * 0.75 || undefined;
      break;
    }
    case 'style:table-column-properties': style.width = lengthOf(get('style:column-width')); break;
    case 'style:table-row-properties':
      style.height = lengthOf(get('style:row-height'));
      style.fixed = get('style:use-optimal-row-height') === 'false';
      break;
    case 'style:table-properties': style.hidden = get('table:display') === 'false'; break;
  }
}

function lookOf(own: Own, normal: number): Look | undefined {
  const look: Look = {};
  for (const key of ['valign', 'wrap', 'bold', 'italic', 'underline', 'strike', 'fill', 'indent', 'turn', 'top', 'right', 'bottom', 'left'] as const) {
    if (own[key]) Object.assign(look, { [key]: own[key] });
  }
  if (own.align && !own.byValue) look.align = own.align;
  if (own.ink && own.ink !== '#000000') look.ink = own.ink;
  if (own.size && Math.abs(own.size - normal) > 0.1) look.scale = Math.min(6, Math.max(0.6, own.size / normal));
  return Object.keys(look).length ? look : undefined;
}

/** "value()>=0" */
function meets(test: string, value: number): boolean {
  const [, sign, text] = /^value\(\)\s*(<=|>=|!=|<|>|=)\s*(-?[\d.]+)$/.exec(test) ?? [];
  const other = Number(text);
  return sign === '<' ? value < other : sign === '<=' ? value <= other : sign === '>' ? value > other : sign === '>=' ? value >= other : sign === '=' ? value === other : sign === '!=' && value !== other;
}
