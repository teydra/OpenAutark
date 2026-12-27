// Where an OpenDocument shape lies (24.12.2026). A plain one says its corner and its size. A turned one says its size and a row of
// steps ("rotate (0.5) translate (3cm 4cm)") that begin at the slide's corner, count angles the other way round, and are done
// from left to right.
// Owns: an element's place and outline. Never: fills, lines or words.

import type { Box } from '../model.ts';
import { corners, outline, polygon } from '../outline.ts';
import { get, kid, num } from '../tree.ts';
import type { El } from '../tree.ts';
import { enhanced, stretched, throughPoints } from './geometry.ts';
import type { Shaped } from './geometry.ts';
import { points, said } from './styles.ts';
import type { Chain } from './styles.ts';

const length = (el: El | undefined, name: string): number | undefined => points(get(el, name));

/** x' = a·x + c·y + e, y' = b·x + d·y + f. */
type Steps = [a: number, b: number, c: number, d: number, e: number, f: number];

function stepsOf(value: string | undefined): Steps {
  let at: Steps = [1, 0, 0, 1, 0, 0];
  for (const [, name, inner] of (value ?? '').slice(0, 2_000).matchAll(/([a-zA-Z]+)\s{0,5}\(([^()]{0,300})\)/g)) {
    const words = inner!.trim().split(/[\s,]+/);
    const number = (i: number, usual = 0): number => { const one = Number(words[i]); return words[i] && Number.isFinite(one) ? one : usual; };
    const turn = /deg$/.test(words[0] ?? '') ? (parseFloat(words[0]!) * Math.PI) / 180 : number(0);
    const step: Steps | undefined = name === 'rotate' ? [Math.cos(turn), -Math.sin(turn), Math.sin(turn), Math.cos(turn), 0, 0]
      : name === 'translate' ? [1, 0, 0, 1, points(words[0]) ?? 0, points(words[1]) ?? 0]
        : name === 'scale' ? [number(0, 1), 0, 0, number(1, number(0, 1)), 0, 0]
          : name === 'skewX' ? [1, 0, -Math.tan(turn), 1, 0, 0]
            : name === 'skewY' ? [1, -Math.tan(turn), 0, 1, 0, 0]
              : name === 'matrix' ? [number(0, 1), number(1), number(2), number(3, 1), points(words[4]) ?? 0, points(words[5]) ?? 0] : undefined;
    if (!step || step.some((one) => !Number.isFinite(one))) continue;
    const [a, b, c, d, e, f] = at;
    const [A, B, C, D, E, F] = step;
    at = [A * a + C * b, B * a + D * b, A * c + C * d, B * c + D * d, A * e + C * f + E, B * e + D * f + F];
  }
  return at;
}

const near = (value: number): number => (Number.isFinite(value) ? Math.max(-200_000, Math.min(200_000, value)) : 0);

/** The place of a shape; null when it says none. */
export function placeOf(el: El): Box | null {
  const inner = kid(el, 'text-box');
  const [rx, ry] = [length(el, 'svg:r') ?? length(el, 'svg:rx'), length(el, 'svg:r') ?? length(el, 'svg:ry')];
  const w = length(el, 'svg:width') ?? length(inner, 'fo:min-width') ?? (rx === undefined ? undefined : rx * 2);
  const h = length(el, 'svg:height') ?? length(inner, 'fo:min-height') ?? (ry === undefined ? undefined : ry * 2);
  const [cx, cy] = [length(el, 'svg:cx'), length(el, 'svg:cy')];
  const [x, y] = [length(el, 'svg:x') ?? (cx !== undefined && w !== undefined ? cx - w / 2 : undefined), length(el, 'svg:y') ?? (cy !== undefined && h !== undefined ? cy - h / 2 : undefined)];
  const steps = get(el, 'draw:transform');
  if ((w === undefined && h === undefined) || (x === undefined && y === undefined && !steps)) return null;
  const [width, height, left, top] = [Math.abs(w ?? 0), Math.abs(h ?? 0), x ?? 0, y ?? 0];
  if (!steps) return { x: left, y: top, w: width, h: height, turn: 0, flipX: false, flipY: false };
  const [a, b, c, d, e, f] = stepsOf(steps);
  const wide = Math.hypot(a, b) || 1;
  const across = a * d - b * c;
  const [midX, midY] = [left + width / 2, top + height / 2];
  const [w2, h2] = [near(width * wide), near((height * Math.abs(across)) / wide)];
  const turn = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  return { x: near(a * midX + c * midY + e - w2 / 2), y: near(b * midX + d * midY + f - h2 / 2), w: w2, h: h2, turn: turn > 359.99 ? 0 : turn, flipX: false, flipY: across < 0 };
}

const NO_ROOM: [number, number, number, number] = [0, 0, 0, 0];

/** A line from one point to another: its box, mirrored where it runs back or up. */
export function lineBox(el: El): Box | null {
  const [x1, y1, x2, y2] = ['svg:x1', 'svg:y1', 'svg:x2', 'svg:y2'].map((name) => length(el, name));
  if (x1 === undefined || y1 === undefined || x2 === undefined || y2 === undefined) return null;
  return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1), turn: 0, flipX: x2 < x1, flipY: y2 < y1 };
}

/** A connector's outline. The file holds the way it took, in hundredths of a millimetre from a corner that changed between versions; its first point is always where the connector starts. */
export function connected(el: El, box: Box): { shaped: Shaped; box: Box } {
  const way = get(el, 'svg:d');
  const first = /^\s{0,20}[Mm]\s{0,20}(-?[\d.]{1,20})[\s,]{1,20}(-?[\d.]{1,20})/.exec(way ?? '');
  if (way && first) {
    const [x, y] = [Number(first[1]) - (box.flipX ? box.w : 0) * (2_540 / 72), Number(first[2]) - (box.flipY ? box.h : 0) * (2_540 / 72)];
    if (Number.isFinite(x) && Number.isFinite(y)) {
      const { path } = stretched(way, `${x} ${y} 2540 2540`, 72, 72);
      return { shaped: { path, open: true, room: NO_ROOM }, box: { ...box, flipX: false, flipY: false } };
    }
  }
  const type = get(el, 'draw:type') ?? 'standard';
  return { shaped: { ...outline(type === 'standard' ? 'bentConnector3' : type === 'curve' ? 'curvedConnector3' : 'line', box.w, box.h), room: NO_ROOM }, box };
}

/** A regular polygon or a star in the box. */
function regular(el: El, w: number, h: number): string {
  const count = Math.max(3, Math.min(200, Math.round(num(el, 'draw:corners') ?? 5)));
  const inner = get(el, 'draw:concave') === 'true' ? 1 - Math.max(0, Math.min(100, parseFloat(get(el, 'draw:sharpness') ?? '50') || 0)) / 100 : 0;
  const at: number[] = [];
  for (let i = 0; i < count * (inner ? 2 : 1); i++) {
    const turn = (i * 2 * Math.PI) / (count * (inner ? 2 : 1)) - Math.PI / 2;
    const far = inner && i % 2 ? inner : 1;
    at.push(w / 2 + (w / 2) * far * Math.cos(turn), h / 2 + (h / 2) * far * Math.sin(turn));
  }
  return polygon(...at);
}

/** The outline of a shape of known size. */
export function outlineOf(el: El, box: Box, chain: Chain): Shaped {
  const { w, h } = box;
  const plain = (name: string, adj?: Map<string, number>): Shaped => ({ ...outline(name, w, h, adj), room: NO_ROOM });
  switch (el.name) {
    case 'custom-shape': { const geom = kid(el, 'enhanced-geometry'); return geom ? enhanced(geom, w, h) : plain('rect'); }
    case 'polygon': return { ...throughPoints(get(el, 'draw:points'), get(el, 'svg:viewBox'), w, h, true), room: NO_ROOM };
    case 'polyline': return { ...throughPoints(get(el, 'draw:points'), get(el, 'svg:viewBox'), w, h, false), room: NO_ROOM };
    case 'path': return { ...stretched(get(el, 'svg:d') ?? '', get(el, 'svg:viewBox'), w, h), room: NO_ROOM };
    case 'regular-polygon': return { path: regular(el, w, h), open: false, room: NO_ROOM };
    case 'circle': case 'ellipse': {
      const kind = get(el, 'draw:kind');
      const [from, to] = [num(el, 'draw:start-angle') ?? 0, num(el, 'draw:end-angle') ?? 0];
      if (!kind || kind === 'full' || from === to) return { ...outline('ellipse', w, h), room: [w * 0.146, h * 0.146, w * 0.146, h * 0.146] };
      return plain(kind === 'section' ? 'pie' : kind === 'cut' ? 'chord' : 'arc', new Map([['adj1', (360 - to) * 60_000], ['adj2', (360 - from) * 60_000]]));
    }
    default: {
      const round = Math.max(0, length(el, 'draw:corner-radius') ?? points(said(chain, 'graphic-properties', 'draw:corner-radius')) ?? 0);
      return round ? { path: corners(w, h, round, round, round, round), open: false, room: NO_ROOM } : plain('rect');
    }
  }
}
