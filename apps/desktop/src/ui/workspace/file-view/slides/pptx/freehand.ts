// A shape drawn by hand or converted from one: its own points instead of a name (24.12.2026). Points may be formulas ("guides"),
// which are worked out here with Office's small set of operations.
// Owns: a:custGeom to an SVG path. Never: knows the named shapes (outline.ts).

import type { Outline } from '../outline.ts';
import { polygon } from '../outline.ts';
import { get, kid, kidsOf, num } from '../tree.ts';
import type { El } from '../tree.ts';

const MOST = 20_000; // points of one outline
const TURN = 21_600_000; // a full turn in Office's angles
const angle = (value: number): number => (value / TURN) * 2 * Math.PI;

/** Names to numbers: the ones Office sets, then the shape's own formulas in their order. */
function guides(geom: El, w: number, h: number): (word: string | undefined) => number {
  const known = new Map<string, number>([
    ['l', 0], ['t', 0], ['r', w], ['b', h], ['w', w], ['h', h], ['hc', w / 2], ['vc', h / 2], ['ss', Math.min(w, h)], ['ls', Math.max(w, h)],
    ['cd2', TURN / 2], ['cd4', TURN / 4], ['cd8', TURN / 8], ['3cd4', (TURN * 3) / 4], ['3cd8', (TURN * 3) / 8], ['5cd8', (TURN * 5) / 8], ['7cd8', (TURN * 7) / 8],
  ]);
  for (const part of [2, 3, 4, 5, 6, 8, 10, 12, 16, 32]) known.set(`wd${part}`, w / part).set(`hd${part}`, h / part).set(`ssd${part}`, Math.min(w, h) / part);
  const value = (word: string | undefined): number => {
    const number = known.get(word ?? '') ?? Number(word);
    return Number.isFinite(number) ? number : 0;
  };
  for (const list of ['avLst', 'gdLst']) {
    for (const gd of kidsOf(kid(geom, list), 'gd').slice(0, 3_000)) {
      const [op, ...words] = (get(gd, 'fmla') ?? '').trim().split(/\s+/);
      const [x = 0, y = 0, z = 0] = words.map(value);
      const result = op === 'val' ? x : op === '*/' ? (x * y) / (z || 1) : op === '+-' ? x + y - z : op === '+/' ? (x + y) / (z || 1) : op === '?:' ? (x > 0 ? y : z)
        : op === 'abs' ? Math.abs(x) : op === 'min' ? Math.min(x, y) : op === 'max' ? Math.max(x, y) : op === 'pin' ? Math.min(z, Math.max(x, y)) : op === 'sqrt' ? Math.sqrt(Math.max(0, x))
        : op === 'mod' ? Math.hypot(x, y, z) : op === 'sin' ? x * Math.sin(angle(y)) : op === 'cos' ? x * Math.cos(angle(y)) : op === 'tan' ? x * Math.tan(angle(y))
        : op === 'at2' ? (Math.atan2(y, x) / (2 * Math.PI)) * TURN : op === 'cat2' ? x * Math.cos(Math.atan2(z, y)) : op === 'sat2' ? x * Math.sin(Math.atan2(z, y)) : 0;
      known.set(get(gd, 'name') ?? '', Number.isFinite(result) ? result : 0);
    }
  }
  return value;
}

const n = (value: number): string => String(Math.round(value * 100) / 100);

/** The outline of `geom` in a box of w × h points. */
export function freehand(geom: El, w: number, h: number): Outline {
  let path = '';
  let open = true;
  let count = 0;
  for (const one of kidsOf(kid(geom, 'pathLst'), 'path')) {
    // Without its own size a path is measured in the file's units, of which a point has 12,700.
    const [pw, ph] = [num(one, 'w') || w * 12_700, num(one, 'h') || h * 12_700];
    const [sx, sy] = [pw ? w / pw : 1, ph ? h / ph : 1];
    const value = guides(geom, pw, ph);
    let [x, y] = [0, 0];
    let [startX, startY] = [0, 0];
    if (get(one, 'fill') !== 'none') open = false;
    for (const step of one.kids) {
      if ((count += step.kids.length + 1) > MOST) break;
      const at = kidsOf(step, 'pt').map((pt) => [value(get(pt, 'x')), value(get(pt, 'y'))] as const);
      const points = at.map(([px, py]) => `${n(px * sx)} ${n(py * sy)}`).join(' ');
      const last = at[at.length - 1];
      if (step.name === 'close') { path += 'Z'; [x, y] = [startX, startY]; continue; }
      if (step.name === 'arcTo') {
        const [rx, ry] = [Math.abs(value(get(step, 'wR'))), Math.abs(value(get(step, 'hR')))];
        const [from, sweep] = [angle(value(get(step, 'stAng'))), Math.max(-2 * Math.PI, Math.min(2 * Math.PI, angle(value(get(step, 'swAng')))))];
        const [cx, cy] = [x - rx * Math.cos(from), y - ry * Math.sin(from)];
        // In two halves, so that a full circle does not end where it begins.
        for (const part of [0.5, 1]) {
          [x, y] = [cx + rx * Math.cos(from + sweep * part), cy + ry * Math.sin(from + sweep * part)];
          path += `A${n(rx * sx)} ${n(ry * sy)} 0 0 ${sweep > 0 ? 1 : 0} ${n(x * sx)} ${n(y * sy)}`;
        }
        continue;
      }
      if (!last) continue;
      if (step.name === 'moveTo') { path += `M${points}`; [startX, startY] = last; }
      else if (step.name === 'lnTo') path += `L${points}`;
      else if (step.name === 'cubicBezTo' && at.length === 3) path += `C${points}`;
      else if (step.name === 'quadBezTo' && at.length === 2) path += `Q${points}`;
      else continue;
      [x, y] = last;
    }
  }
  if (!path.startsWith('M')) return { path: polygon(0, 0, w, 0, w, h, 0, h), open: false };
  return { path, open };
}
