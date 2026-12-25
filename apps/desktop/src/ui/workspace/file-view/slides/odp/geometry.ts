// The outline of an OpenDocument shape (24.12.2026). The file brings each shape's outline with it, as a path whose points may be
// small formulas over the shape's handles ("?f3", "$0 *height/21600"), so no list of shapes is needed here. The formulas are
// worked out by a tiny reader of its own: nothing out of a file is ever run.
// Owns: enhanced paths, plain paths and lists of points to an SVG path. Never: places or fills.

import { outline, polygon, wordsRoom } from '../outline.ts';
import type { Outline } from '../outline.ts';
import { get, kidsOf } from '../tree.ts';
import type { El } from '../tree.ts';

const MOST = 20_000; // words of one path
const n = (value: number): string => String(Math.round((Number.isFinite(value) ? Math.max(-200_000, Math.min(200_000, value)) : 0) * 100) / 100);
const numbersOf = (text: string | undefined): number[] => (text ?? '').trim().split(/[\s,]+/).slice(0, MOST).map(Number).map((one) => (Number.isFinite(one) ? one : 0));

/** A formula to a number: + - * / and brackets, the shape's names, and a handful of functions. */
class Sums {
  readonly #known: ReadonlyMap<string, number>;
  readonly #formulas = new Map<string, string>();
  readonly #done = new Map<string, number>();
  readonly #handles: number[];
  #left = 50_000; // steps for one shape: formulas may call each other

  constructor(geom: El, known: ReadonlyMap<string, number>) {
    this.#known = known;
    this.#handles = numbersOf(get(geom, 'draw:modifiers'));
    for (const one of kidsOf(geom, 'equation').slice(0, 3_000)) this.#formulas.set(get(one, 'draw:name') ?? '', get(one, 'draw:formula') ?? '');
  }

  /** One word of a path: a number, "$0" or "?f1". */
  word(word: string | undefined): number {
    if (!word) return 0;
    const number = Number(word);
    return Number.isFinite(number) ? number : this.#name(word);
  }

  #name(word: string): number {
    if (word.startsWith('$')) return this.#handles[Number(word.slice(1))] ?? 0;
    if (!word.startsWith('?')) return this.#known.get(word) ?? 0;
    const name = word.slice(1);
    const done = this.#done.get(name);
    if (done !== undefined) return done;
    this.#done.set(name, 0); // a formula that needs itself
    const value = this.sum(this.#formulas.get(name) ?? '0');
    this.#done.set(name, value);
    return value;
  }

  sum(formula: string): number {
    const words = formula.slice(0, 2_000).match(/[?$]?[A-Za-z_][\w]*|\$\d+|\d+(?:\.\d+)?(?:[eE][-+]?\d+)?|\.\d+|[-+*/(),]/g) ?? [];
    let at = 0;
    const one = (depth: number): number => {
      if (--this.#left < 0 || depth > 60) return 0;
      const word = words[at++];
      if (word === undefined) return 0;
      if (word === '-') return -one(depth + 1);
      if (word === '+') return one(depth + 1);
      if (word === '(') { const value = add(depth + 1); if (words[at] === ')') at++; return value; }
      if (words[at] === '(' && /^[a-z]/i.test(word)) {
        at++;
        const given: number[] = [];
        while (at < words.length && words[at] !== ')') { given.push(add(depth + 1)); if (words[at] === ',') at++; else break; }
        if (words[at] === ')') at++;
        return called(word, given);
      }
      return this.word(word);
    };
    const times = (depth: number): number => {
      let value = one(depth);
      while (words[at] === '*' || words[at] === '/') { const sign = words[at++]; const next = one(depth); value = sign === '*' ? value * next : next ? value / next : 0; }
      return value;
    };
    const add = (depth: number): number => {
      let value = times(depth);
      while (words[at] === '+' || words[at] === '-') { const sign = words[at++]; const next = times(depth); value = sign === '+' ? value + next : value - next; }
      return value;
    };
    const value = add(0);
    return Number.isFinite(value) ? value : 0;
  }
}

function called(name: string, [x = 0, y = 0, z = 0]: number[]): number {
  switch (name) {
    case 'abs': return Math.abs(x);
    case 'sqrt': return Math.sqrt(Math.max(0, x));
    case 'sin': return Math.sin(x);
    case 'cos': return Math.cos(x);
    case 'tan': return Math.tan(x);
    case 'atan': return Math.atan(x);
    case 'atan2': return Math.atan2(x, y);
    case 'min': return Math.min(x, y);
    case 'max': return Math.max(x, y);
    case 'if': return x > 0 ? y : z;
    default: return 0;
  }
}

export interface Shaped extends Outline {
  /** Where the words stand: room kept free at left, top, right and bottom. */
  room: [number, number, number, number];
}

const radians = (degrees: number): number => (degrees * Math.PI) / 180;

/** A draw:enhanced-geometry in a box of w × h points. */
export function enhanced(geom: El, w: number, h: number): Shaped {
  const type = (get(geom, 'draw:type') ?? 'rectangle').replace(/^ooxml-/, '');
  const words = (get(geom, 'draw:enhanced-path') ?? '').match(/[A-Za-z]|[?$][\w]+|-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?/g)?.slice(0, MOST);
  if (!words?.length) {
    const name = ({ rectangle: 'rect', 'round-rectangle': 'roundRect', 'isosceles-triangle': 'triangle', 'right-triangle': 'rtTriangle', 'right-arrow': 'rightArrow', 'left-arrow': 'leftArrow', 'up-arrow': 'upArrow', 'down-arrow': 'downArrow', cross: 'plus', ring: 'donut' } as Record<string, string>)[type] ?? type;
    return { ...outline(name, w, h), room: wordsRoom(name, w, h) };
  }
  const hundredths = [(w * 2_540) / 72, (h * 2_540) / 72] as const;
  const [vx = 0, vy = 0, vw = 0, vh = 0] = numbersOf(get(geom, 'svg:viewBox') ?? '0 0 21600 21600');
  const [cw, ch] = [vw > 0 ? vw : hundredths[0] || 1, vh > 0 ? vh : hundredths[1] || 1];
  const sums = new Sums(geom, new Map([
    ['left', vx], ['top', vy], ['right', vx + cw], ['bottom', vy + ch], ['width', cw], ['height', ch], ['logwidth', hundredths[0]], ['logheight', hundredths[1]], ['xstretch', 0], ['ystretch', 0],
    ['pi', Math.PI], ['hasstroke', 1], ['hasfill', 1],
  ]));
  // Some shapes grow only in the middle, so that round corners stay round on a long one.
  const [midX, midY] = [get(geom, 'draw:path-stretchpoint-x'), get(geom, 'draw:path-stretchpoint-y')].map((one) => (one === undefined ? null : Number(one) || 0)) as [number | null, number | null];
  const [longX, longY] = [midX !== null && h ? Math.max(1, w / h) : 1, midY !== null && w ? Math.max(1, h / w) : 1];
  const [sx, sy] = [w / cw / longX, h / ch / longY];
  const [mirrorX, mirrorY] = [get(geom, 'draw:mirror-horizontal') === 'true', get(geom, 'draw:mirror-vertical') === 'true'];
  const X = (x: number): number => { const at = (x - vx + (midX !== null && x > midX ? (longX - 1) * cw : 0)) * sx; return mirrorX ? w - at : at; };
  const Y = (y: number): number => { const at = (y - vy + (midY !== null && y > midY ? (longY - 1) * ch : 0)) * sy; return mirrorY ? h - at : at; };
  const way = (clockwise: boolean): 0 | 1 => (clockwise !== (mirrorX !== mirrorY) ? 1 : 0);
  const point = (x: number, y: number): string => `${n(X(x))} ${n(Y(y))}`;

  let path = '';
  let filled = false; // one part of it, at least, is meant to be filled
  let part = '';
  let hollow = false;
  let [x, y] = [0, 0];
  let [startX, startY] = [0, 0];
  const end = (): void => { if (part) { path += part; if (!hollow) filled = true; } part = ''; hollow = false; };
  const go = (command: string, nx: number, ny: number): void => { part += command; [x, y] = [nx, ny]; };
  /** Along an ellipse in two halves, so that a full one does not end where it begins. */
  const along = (cx: number, cy: number, rx: number, ry: number, from: number, sweep: number): void => {
    for (const half of [0.5, 1]) {
      const at = from + sweep * half;
      const [nx, ny] = [cx + rx * Math.cos(at), cy + ry * Math.sin(at)];
      go(`A${n(Math.abs(rx * sx))} ${n(Math.abs(ry * sy))} 0 0 ${way(sweep > 0)} ${point(nx, ny)}`, nx, ny);
    }
  };
  const reach = (nx: number, ny: number, fresh: boolean): void => {
    if (fresh || !part) { go(`M${point(nx, ny)}`, nx, ny); [startX, startY] = [nx, ny]; } else go(`L${point(nx, ny)}`, nx, ny);
  };
  const takes: Record<string, number> = { M: 2, L: 2, C: 6, Q: 4, X: 2, Y: 2, A: 8, B: 8, W: 8, V: 8, T: 6, U: 6, G: 4 };
  for (let at = 0; at < words.length;) {
    const command = words[at++]!;
    if (command === 'N') { end(); continue; }
    if (command === 'Z') { if (part) part += 'Z'; [x, y] = [startX, startY]; continue; }
    if (command === 'F') { hollow = true; continue; }
    const size = takes[command];
    if (!size) continue;
    for (let turn = 0; at + size <= words.length && !/^[A-Za-z]/.test(words[at]!); turn++, at += size) {
      const v = words.slice(at, at + size).map((word) => sums.word(word));
      const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, i = 0] = v;
      if (command === 'M') reach(a, b, turn === 0);
      else if (command === 'L') reach(a, b, false);
      else if (command === 'C') go(`C${point(a, b)} ${point(c, d)} ${point(e, f)}`, e, f);
      else if (command === 'Q') go(`Q${point(a, b)} ${point(c, d)}`, c, d);
      else if (command === 'X' || command === 'Y') {
        // A quarter of an ellipse that sets out along x, or along y; the next one takes the other way.
        const flat = (command === 'X') === (turn % 2 === 0);
        const clockwise = ((a - x) * (b - y) > 0) === flat;
        go(`A${n(Math.abs((a - x) * sx))} ${n(Math.abs((b - y) * sy))} 0 0 ${way(clockwise)} ${point(a, b)}`, a, b);
      } else if (command === 'G') along(x - a * Math.cos(radians(c)), y - b * Math.sin(radians(c)), a, b, radians(c), radians(Math.max(-360, Math.min(360, d))));
      else if (command === 'T' || command === 'U') {
        const sweep = Math.min(360, Math.abs(f - e) <= 360 ? (f - e < 0 ? f - e + 360 : f - e) : 360);
        reach(a + c * Math.cos(radians(e)), b + d * Math.sin(radians(e)), command === 'U');
        along(a, b, c, d, radians(e), radians(sweep));
      } else {
        // Part of the ellipse in the box a b – c d, from the ray through e f to the one through g i.
        const [cx, cy, rx, ry] = [(a + c) / 2, (b + d) / 2, Math.abs(c - a) / 2 || 1, Math.abs(d - b) / 2 || 1];
        const [from, to] = [Math.atan2((f - cy) / ry, (e - cx) / rx), Math.atan2((i - cy) / ry, (g - cx) / rx)];
        const clockwise = command === 'W' || command === 'V';
        const round = 2 * Math.PI;
        const span = ((((clockwise ? to - from : from - to) % round) + round) % round) || round;
        reach(cx + rx * Math.cos(from), cy + ry * Math.sin(from), command === 'B' || command === 'V');
        along(cx, cy, rx, ry, from, clockwise ? span : -span);
      }
    }
  }
  end();
  const area = (get(geom, 'draw:text-areas') ?? '').trim().split(/\s+/).slice(0, 4);
  let room: Shaped['room'] = [0, 0, 0, 0];
  if (area.length === 4) {
    const [l, t, r, b] = area.map((word) => sums.word(word)) as [number, number, number, number];
    const [xs, ys] = [[X(l), X(r)].sort((p, q) => p - q), [Y(t), Y(b)].sort((p, q) => p - q)] as [number[], number[]];
    room = [xs[0]!, ys[0]!, w - xs[1]!, h - ys[1]!];
    // Room for no word at all is a formula this reader did not understand.
    if (w - room[0] - room[2] < w * 0.05 || h - room[1] - room[3] < h * 0.05) room = [0, 0, 0, 0];
  }
  return path.startsWith('M') ? { path, open: !filled, room } : { path: polygon(0, 0, w, 0, w, h, 0, h), open: false, room };
}

/** An SVG path (`svg:d`) stretched from its own box to one of w × h points. */
export function stretched(d: string, box: string | undefined, w: number, h: number): Outline {
  const words = d.match(/[A-Za-z]|-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?/g)?.slice(0, MOST * 5) ?? [];
  const [vx = 0, vy = 0, vw = 0, vh = 0] = numbersOf(box);
  const [sx, sy] = [vw > 0 ? w / vw : 1, vh > 0 ? h / vh : 1];
  const takes: Record<string, string> = { m: 'xy', l: 'xy', t: 'xy', h: 'x', v: 'y', c: 'xyxyxy', s: 'xyxy', q: 'xyxy', a: 'XYnnnxy' };
  let path = '';
  for (let at = 0; at < words.length;) {
    const word = words[at++]!;
    const kind = word.toLowerCase();
    if (kind === 'z') { if (path) path += 'Z'; continue; }
    const pattern = takes[kind];
    if (!pattern) continue;
    for (let turn = 0; at + pattern.length <= words.length && !/^[A-Za-z]/.test(words[at]!); turn++, at += pattern.length) {
      const from = word === kind && path ? [0, 0] : [vx, vy]; // steps from the last point know no corner; the very first point does
      const given = [...pattern].map((axis, i) => {
        const value = Number(words[at + i]) || 0;
        return axis === 'x' ? (value - from[0]!) * sx : axis === 'y' ? (value - from[1]!) * sy : axis === 'X' ? value * sx : axis === 'Y' ? value * sy : value;
      });
      const name = !path ? 'M' : kind === 'm' && turn ? (word === kind ? 'l' : 'L') : word;
      path += `${name}${given.map(n).join(' ')}`;
    }
  }
  return path.startsWith('M') ? { path, open: !/z/i.test(d) } : { path: polygon(0, 0, w, 0, w, h, 0, h), open: false };
}

/** draw:points ("0,0 1000,500 …") in a box of w × h points. */
export function throughPoints(list: string | undefined, box: string | undefined, w: number, h: number, closed: boolean): Outline {
  const at = numbersOf(list);
  const [vx = 0, vy = 0, vw = 0, vh = 0] = numbersOf(box);
  const [sx, sy] = [vw > 0 ? w / vw : 1, vh > 0 ? h / vh : 1];
  if (at.length < 4) return { path: polygon(0, 0, w, 0, w, h, 0, h), open: !closed };
  const path = polygon(...at.slice(0, at.length - (at.length % 2)).map((value, i) => (i % 2 ? (value - vy) * sy : (value - vx) * sx)));
  return { path: closed ? path : path.slice(0, -1), open: !closed };
}
