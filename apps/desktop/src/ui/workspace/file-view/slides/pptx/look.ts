// A deck's theme and what it makes of the colours, fills and lines a shape names (24.12.2026). A slide hardly ever says "blue":
// it says "accent 1", the master maps that to a place in the theme, and changes (lighter, stronger, half clear) follow in order.
// Owns: theme, colour, fill, line, shadow and background out of DrawingML. Never: knows where a shape gets its place or its words.

import { NAMED, changed, fromHsl, fromLight, hexOf, mixed, rgbOf } from '../colors.ts';
import type { Rgb } from '../colors.ts';
import type { Fill, Line, LineEnd, Paint, Shadow } from '../model.ts';
import { NO_CROP } from '../model.ts';
import { down, get, kid, kidsOf, num } from '../tree.ts';
import type { El, Rels } from '../tree.ts';

/** English metric units in a point. */
export const EMU = 12_700;

export interface Theme {
  colors: Map<string, string>;
  /** The fonts of headings and of all other text. */
  major: string;
  minor: string;
  fills: El[];
  grounds: El[];
  lines: El[];
  effects: El[];
  rels: Rels;
}

/** A theme as one master uses it: `map` says which of its colours "text 1" or "background 2" are there. */
export interface Look { theme: Theme; map: Map<string, string> }

const OFFICE = { dk1: '000000', lt1: 'ffffff', dk2: '44546a', lt2: 'e7e6e6', accent1: '4472c4', accent2: 'ed7d31', accent3: 'a5a5a5', accent4: 'ffc000', accent5: '5b9bd5', accent6: '70ad47', hlink: '0563c1', folHlink: '954f72' };

export function themeOf(root: El | undefined, rels: Rels): Theme {
  const elements = kid(root, 'themeElements');
  const colors = new Map<string, string>(Object.entries(OFFICE));
  for (const one of kid(elements, 'clrScheme')?.kids ?? []) {
    const value = one.kids[0];
    const rgb = value && (rgbOf(value.name === 'sysClr' ? get(value, 'lastClr') : get(value, 'val')) ?? rgbOf(NAMED[get(value, 'val') ?? '']));
    if (rgb) colors.set(one.name, hexOf(rgb).slice(1));
  }
  const font = (which: string): string => get(down(elements, 'fontScheme', which, 'latin'), 'typeface') ?? '';
  const list = (which: string): El[] => down(elements, 'fmtScheme', which)?.kids ?? [];
  return {
    colors, major: font('majorFont'), minor: font('minorFont'), rels,
    fills: list('fillStyleLst'), grounds: list('bgFillStyleLst'), lines: list('lnStyleLst'), effects: list('effectStyleLst'),
  };
}

/** The mapping a master or a slide writes; what it leaves out keeps the usual. */
export function mapOf(el: El | undefined): Map<string, string> {
  const map = new Map([['bg1', 'lt1'], ['tx1', 'dk1'], ['bg2', 'lt2'], ['tx2', 'dk2']]);
  for (const key of map.keys()) map.set(key, get(el, key) ?? map.get(key)!);
  return map;
}

export const themeColor = (look: Look, name: string): string => `#${look.theme.colors.get(look.map.get(name) ?? name) ?? '000000'}`;

function baseOf(el: El, look: Look, ph: Paint | undefined): Rgb | undefined {
  switch (el.name) {
    case 'srgbClr': return rgbOf(get(el, 'val'));
    case 'schemeClr': return get(el, 'val') === 'phClr' ? rgbOf(ph?.color ?? '000000') : rgbOf(themeColor(look, get(el, 'val') ?? ''));
    case 'sysClr': return rgbOf(get(el, 'lastClr')) ?? (get(el, 'val') === 'window' ? [1, 1, 1] : [0, 0, 0]);
    case 'prstClr': return rgbOf(NAMED[(get(el, 'val') ?? '').replace(/^dark/, 'dk').replace(/^light/, 'lt')] ?? '808080');
    case 'scrgbClr': return ['r', 'g', 'b'].map((one) => fromLight((num(el, one) ?? 0) / 100_000)) as Rgb;
    case 'hslClr': return fromHsl([(num(el, 'hue') ?? 0) / 21_600_000, (num(el, 'sat') ?? 0) / 100_000, (num(el, 'lum') ?? 0) / 100_000]);
    default: return undefined;
  }
}

/** The colour written in `holder` (a:solidFill, a:gs, a:fontRef …). `ph`: the colour a theme's style is used with. */
export function paintOf(holder: El | undefined, look: Look, ph?: Paint): Paint | undefined {
  for (const el of holder?.kids ?? []) {
    let rgb = baseOf(el, look, ph);
    if (!rgb) continue;
    let alpha = get(el, 'val') === 'phClr' ? ph?.alpha ?? 1 : 1;
    for (const change of el.kids) {
      const value = (num(change, 'val') ?? 0) / 100_000;
      if (change.name === 'alpha') alpha = value;
      else if (change.name === 'alphaMod') alpha *= value;
      else rgb = changed(rgb, change.name, value) ?? rgb;
    }
    return { color: hexOf(rgb), alpha: Math.max(0, Math.min(1, alpha)) };
  }
  return undefined;
}

function gradient(el: El, look: Look, ph: Paint | undefined): Fill | null {
  const stops: ({ at: number } & Paint)[] = [];
  for (const one of kidsOf(kid(el, 'gsLst'), 'gs').slice(0, 20)) {
    const paint = paintOf(one, look, ph);
    if (paint) stops.push({ at: Math.max(0, Math.min(1, (num(one, 'pos') ?? 0) / 100_000)), ...paint });
  }
  if (!stops.length) return null;
  stops.sort((a, b) => a.at - b.at);
  const round = !!kid(el, 'path');
  return { kind: 'gradient', stops, round, angle: (num(kid(el, 'lin'), 'ang') ?? 0) / 60_000 };
}

/** A picture as a filling: what of it is cut away, and how far it reaches beyond the shape or stays inside. */
export function pictureFill(el: El | undefined, rels: Rels): Fill | null {
  const blip = kid(el, 'blip');
  const rel = blip && rels.get(get(blip, 'r:embed') ?? '');
  if (!rel || rel.web) return null;
  const side = (from: El | undefined, name: string): number => Math.max(-20, Math.min(0.99, (num(from, name) ?? 0) / 100_000));
  const src = kid(el, 'srcRect');
  let crop = src ? { left: side(src, 'l'), top: side(src, 't'), right: side(src, 'r'), bottom: side(src, 'b') } : NO_CROP;
  const room = down(el, 'stretch', 'fillRect');
  if (room?.attrs.trim()) {
    const [l, t, r, b] = [side(room, 'l'), side(room, 't'), side(room, 'r'), side(room, 'b')];
    const across = (1 - crop.left - crop.right) / Math.max(0.01, 1 - l - r);
    const down_ = (1 - crop.top - crop.bottom) / Math.max(0.01, 1 - t - b);
    crop = { left: crop.left - l * across, top: crop.top - t * down_, right: crop.right - r * across, bottom: crop.bottom - b * down_ };
  }
  return { kind: 'picture', part: rel.target, crop, cover: !!kid(el, 'tile'), alpha: Math.max(0, Math.min(1, (num(kid(blip, 'alphaModFix'), 'amt') ?? 100_000) / 100_000)) };
}

/** What `holder` fills with; null: nothing at all, undefined: it says nothing about it. */
export function fillOf(holder: El | undefined, look: Look, rels: Rels, ph?: Paint): Fill | null | undefined {
  for (const el of holder?.kids ?? []) {
    if (el.name === 'noFill') return null;
    if (el.name === 'solidFill') { const paint = paintOf(el, look, ph); return paint ? { kind: 'color', ...paint } : null; }
    if (el.name === 'gradFill') return gradient(el, look, ph);
    if (el.name === 'blipFill') return pictureFill(el, rels);
    if (el.name === 'pattFill') {
      // A pattern is seen as the mixture of its two colours at this size.
      const over = paintOf(kid(el, 'fgClr'), look, ph) ?? { color: '#000000', alpha: 1 };
      const under = paintOf(kid(el, 'bgClr'), look, ph) ?? { color: '#ffffff', alpha: 1 };
      return { kind: 'color', color: hexOf(mixed(rgbOf(over.color)!, rgbOf(under.color)!, 0.35)), alpha: 1 };
    }
  }
  return undefined;
}

/** A style number of the theme's list; 1001 and up mean the list of backgrounds. */
export function themeFill(ref: El | undefined, look: Look): Fill | null | undefined {
  const at = num(ref, 'idx');
  if (at === undefined) return undefined;
  if (at === 0 || at === 1000) return null;
  const style = at > 1000 ? look.theme.grounds[at - 1001] : look.theme.fills[at - 1];
  const ph = paintOf(ref, look);
  return (style && fillOf({ name: 'x', attrs: '', kids: [style], text: '' }, look, look.theme.rels, ph)) ?? (ph ? { kind: 'color', ...ph } : null);
}

const DASHES: Record<string, number[]> = {
  dot: [1, 3], sysDot: [1, 1], dash: [4, 3], sysDash: [3, 1], lgDash: [8, 3], dashDot: [4, 3, 1, 3], lgDashDot: [8, 3, 1, 3], lgDashDotDot: [8, 3, 1, 3, 1, 3], sysDashDot: [3, 1, 1, 1], sysDashDotDot: [3, 1, 1, 1, 1, 1],
};
const ENDS: Record<string, LineEnd> = { triangle: 'triangle', stealth: 'triangle', arrow: 'open', oval: 'oval', diamond: 'diamond' };

/** The line that the nearest of several a:ln give together: each says only what it changes. */
export function lineOf(chain: readonly (El | undefined)[], look: Look, rels: Rels, ph?: Paint): Line | null {
  let fill: Fill | null | undefined;
  for (const one of chain) if ((fill = fillOf(one, look, rels, ph)) !== undefined) break;
  if (!fill || fill.kind === 'picture') return null;
  const paint = fill.kind === 'color' ? fill : fill.stops[0]!;
  const said = (name: string, key: string): string | undefined => {
    for (const one of chain) { const el = kid(one, name); if (el) return get(el, key); }
    return undefined;
  };
  const width = chain.map((one) => num(one, 'w')).find((one) => one !== undefined) ?? 9_525;
  const line: Line = { color: paint.color, alpha: paint.alpha, width: Math.max(0.25, Math.min(200, width / EMU)) };
  const dash = DASHES[said('prstDash', 'val') ?? ''];
  if (dash) line.dash = dash;
  const [start, end] = [ENDS[said('headEnd', 'type') ?? ''], ENDS[said('tailEnd', 'type') ?? '']];
  if (start) line.start = start;
  if (end) line.end = end;
  return line;
}

export const themeLine = (ref: El | undefined, look: Look): El | undefined => look.theme.lines[(num(ref, 'idx') ?? 0) - 1];

/** The shadow a shape names itself or through its style. */
export function shadowOf(spPr: El | undefined, ref: El | undefined, look: Look): Shadow | undefined {
  const own = kid(spPr, 'effectLst');
  const el = kid(own ?? kid(look.theme.effects[(num(ref, 'idx') ?? 0) - 1], 'effectLst'), 'outerShdw');
  const paint = paintOf(el, look, paintOf(ref, look));
  if (!el || !paint || !paint.alpha) return undefined;
  const far = Math.min(200, (num(el, 'dist') ?? 0) / EMU);
  const way = ((num(el, 'dir') ?? 0) / 60_000 / 180) * Math.PI;
  return { ...paint, x: far * Math.cos(way), y: far * Math.sin(way), blur: Math.min(100, (num(el, 'blurRad') ?? 0) / EMU) };
}

/** The background a slide, layout or master sets itself; undefined: the one behind it counts. */
export function groundOf(sheet: El | undefined, look: Look, rels: Rels): Fill | null | undefined {
  const bg = down(sheet, 'cSld', 'bg');
  if (!bg) return undefined;
  const own = kid(bg, 'bgPr');
  return own ? fillOf(own, look, rels) : themeFill(kid(bg, 'bgRef'), look);
}
