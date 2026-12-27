// Fills, lines and shadows of an OpenDocument drawing (24.12.2026). A style names a gradient, a picture or a dash that stands
// elsewhere in the file. Angles count the other way round than on a page.
// Owns: graphic and page properties to the model's fill, line and shadow. Never: knows a shape's outline or its text.

import { colorOf, rgbOf } from '../colors.ts';
import { NO_CROP } from '../model.ts';
import type { Fill, Line, LineEnd, Shadow } from '../model.ts';
import { get, kidsOf } from '../tree.ts';
import type { El } from '../tree.ts';
import { points, said, share } from './styles.ts';
import type { Chain, Styles } from './styles.ts';

const part = (value: number | undefined, usual = 1): number => Math.max(0, Math.min(1, value ?? usual));

/** The name of a file inside the package; undefined for an address outside of it, which is never fetched. */
export function inFile(address: string | undefined): string | undefined {
  const name = address?.trim().replace(/^vnd\.sun\.star\.Package:/, '').replace(/^\.\//, '');
  return name && !/^([a-z][a-z0-9+.-]*:|\/|\.\.)/i.test(name) ? name : undefined;
}

/** What "black, or white on something dark" is on this colour; the usual blue of a new shape counts as light, as in the program. */
export function autoOn(color: string): string {
  const [r = 0, g = 0, b = 0] = rgbOf(color) ?? [1, 1, 1];
  return 0.297 * r + 0.59 * g + 0.113 * b < 0.58 ? '#ffffff' : '#000000';
}

/** The one colour that stands for a fill; undefined for a picture or none. */
export const toneOf = (fill: Fill | null | undefined): string | undefined => (fill?.kind === 'color' ? fill.color : fill?.kind === 'gradient' ? fill.stops[Math.floor(fill.stops.length / 2)]?.color : undefined);

/** "900" is tenths of a degree, "90deg" says its unit. */
function degrees(value: string | undefined): number {
  const found = /^(-?\d+(?:\.\d+)?)(deg|grad|rad)?$/.exec(value?.trim() ?? '');
  if (!found) return 0;
  const number = Number(found[1]);
  return found[2] === 'deg' ? number : found[2] === 'grad' ? number * 0.9 : found[2] === 'rad' ? (number * 180) / Math.PI : number / 10;
}

function gradientOf(el: El, alpha: number): Fill | undefined {
  const [from, to] = [colorOf(get(el, 'draw:start-color')), colorOf(get(el, 'draw:end-color'))];
  const style = get(el, 'draw:style') ?? 'linear';
  const round = style !== 'linear' && style !== 'axial';
  const edge = Math.min(0.95, part(share(get(el, 'draw:border')), 0));
  // Newer files name every colour on the way, the two ends stay for older programs.
  const steps = kidsOf(el, 'gradient-stop').slice(0, 64).flatMap((stop) => {
    const color = colorOf(get(stop, 'loext:color-value') ?? get(stop, 'svg:stop-color'));
    const at = get(stop, 'svg:offset');
    return color ? [{ at: part(share(at) ?? Number(at)) || 0, color, alpha }] : [];
  });
  const along = steps.length > 1 ? steps : from && to ? [{ at: 0, color: from, alpha }, { at: 1, color: to, alpha }] : [];
  if (!along.length) return undefined;
  const turned = (stops: typeof along): typeof along => stops.map((stop) => ({ ...stop, at: 1 - stop.at })).reverse();
  const inset = along.map((stop) => ({ ...stop, at: edge + stop.at * (1 - edge) }));
  // Axial: the first colour at both sides' ends … of the middle; a round one starts at the edge, the model's in the middle.
  const stops = style === 'axial' ? [...turned(inset).map((stop) => ({ ...stop, at: stop.at / 2 })), ...inset.map((stop) => ({ ...stop, at: 0.5 + stop.at / 2 }))] : round ? turned(inset) : inset;
  return { kind: 'gradient', stops, angle: (((90 - degrees(get(el, 'draw:angle'))) % 360) + 360) % 360, round };
}

/** The fill in `holder` of a chain: null is none, undefined says nothing. */
export function fillOf(chain: Chain, styles: Styles, holder = 'graphic-properties'): Fill | null | undefined {
  const of = (name: string): string | undefined => said(chain, holder, name);
  const kind = of('draw:fill');
  const alpha = part(share(of('draw:opacity')));
  const color = colorOf(of('draw:fill-color'));
  const plain: Fill | undefined = color ? { kind: 'color', color, alpha } : undefined;
  if (kind === 'none') return null;
  if (kind === 'gradient') { const el = styles.named('gradient', of('draw:fill-gradient-name')); return (el && gradientOf(el, alpha)) ?? plain; }
  if (kind === 'bitmap') {
    const name = inFile(get(styles.named('fill-image', of('draw:fill-image-name')), 'xlink:href'));
    return name ? { kind: 'picture', part: name, crop: NO_CROP, cover: (of('style:repeat') ?? 'repeat') !== 'stretch', alpha } : plain;
  }
  // Fine lines over the shape: from a little away they are a light tone of their colour.
  if (kind === 'hatch') { const lines = colorOf(get(styles.named('hatch', of('draw:fill-hatch-name')), 'draw:color')); return of('draw:fill-hatch-solid') === 'true' && plain ? plain : lines ? { kind: 'color', color: lines, alpha: alpha * 0.3 } : plain; }
  return plain;
}

function endOf(name: string | undefined): LineEnd | undefined {
  if (!name) return undefined;
  const plain = name.replace(/_20_/g, ' ');
  return /circle|oval/i.test(plain) ? 'oval' : /diamond|square/i.test(plain) ? 'diamond' : /line|open/i.test(plain) ? 'open' : 'triangle';
}

function dashOf(el: El | undefined, width: number): number[] | undefined {
  if (!el) return [3, 1];
  const long = (name: string, usual: number): number => {
    const value = get(el, name);
    const length = share(value) ?? (points(value) ?? width * usual) / width;
    return Math.max(0.05, Math.min(100, length));
  };
  const gap = long('draw:distance', 1);
  const out: number[] = [];
  for (const kind of ['draw:dots1', 'draw:dots2']) for (let i = Math.min(6, Number(get(el, kind)) || 0); i > 0; i--) out.push(long(`${kind}-length`, 1), gap);
  return out.length ? out : undefined;
}

/** The line around or along a shape. `drawn`: it has one even where no style says so. */
export function lineOf(chain: Chain, styles: Styles, drawn: boolean): Line | null {
  const of = (name: string): string | undefined => said(chain, 'graphic-properties', name);
  const kind = of('draw:stroke') ?? (drawn ? 'solid' : 'none');
  if (kind === 'none') return null;
  // A line without a width is the thinnest there is.
  const width = Math.min(500, Math.max(0.5, points(of('svg:stroke-width')) ?? 0));
  const line: Line = { color: colorOf(of('svg:stroke-color')) ?? '#000000', alpha: part(share(of('svg:stroke-opacity'))), width };
  if (kind === 'dash') { const dash = dashOf(styles.named('stroke-dash', of('draw:stroke-dash')), width); if (dash) line.dash = dash; }
  const [start, end] = [endOf(of('draw:marker-start')), endOf(of('draw:marker-end'))];
  if (start) line.start = start;
  if (end) line.end = end;
  return line;
}

export function shadowOf(chain: Chain): Shadow | undefined {
  const of = (name: string): string | undefined => said(chain, 'graphic-properties', name);
  if (of('draw:shadow') !== 'visible') return undefined;
  const near = (name: string, usual: number): number => Math.max(-100, Math.min(100, points(of(name)) ?? usual));
  return { color: colorOf(of('draw:shadow-color')) ?? '#808080', alpha: part(share(of('draw:shadow-opacity'))), x: near('draw:shadow-offset-x', 5.7), y: near('draw:shadow-offset-y', 5.7), blur: Math.max(0, near('draw:shadow-blur', points(of('loext:shadow-blur')) ?? 0)) };
}

/** One side's border of a cell ("0.5pt solid #000000"). */
export function borderOf(value: string | undefined): Line | null | undefined {
  if (value === undefined) return undefined;
  const words = value.trim().slice(0, 100).split(/\s+/);
  const width = words.map((word) => points(word)).find((one) => one !== undefined) ?? 0.75;
  if (!width || words.some((word) => word === 'none' || word === 'hidden')) return null;
  const line: Line = { color: words.map((word) => (word.startsWith('#') ? colorOf(word) : undefined)).find((one) => one) ?? '#000000', alpha: 1, width: Math.min(50, width) };
  if (words.includes('dashed')) line.dash = [3, 2];
  else if (words.includes('dotted')) line.dash = [1, 1];
  return line;
}
