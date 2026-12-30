// Free touches as short words: a tap anywhere, a line, a circle, a formula, several fingers at once, without a model naming every pixel.
// One language for Moonwalk's `m` line and for the `draw` of phone.act, computer.act and browser.act.
// Owns: what the words mean, and the points and times they become. The unit is the caller's: whatever its picture or list counts in.
// Never: touches a screen, or runs a model's formula as code (it is read sign by sign here).

export interface Point { x: number; y: number }
/** One finger: down after `t` ms, through `points`, up after `d` ms more. One point is a tap or a hold. */
export interface Shape { t: number; d: number; points: Point[] }
export interface ShapeOptions {
  /** Where the thing with this number stands, so that a number can take the place of a point. */
  at?(n: number): Point | undefined;
  /** Units per ms when the words name no time. */
  speed?: number;
}

const TAP_MS = 50;
const LINE_MS = 120;
const LONGEST_MS = 10_000;
const STEPS = 64;
const NUM = String.raw`-?\d+(?:\.\d+)?`;
const FUNCTIONS: Record<string, (...v: number[]) => number> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, sqrt: Math.sqrt, abs: Math.abs, exp: Math.exp, min: Math.min, max: Math.max,
};

/** The touches in `words`, "&" between fingers that work at the same time. A string says in one sentence what can't be read. */
export function shapes(words: string, options: ShapeOptions = {}): Shape[] | string {
  try { return words.split('&').map((one) => shape(one.trim(), options)); } catch (error) { return error instanceof Error ? error.message : String(error); }
}

function shape(words: string, { at, speed = 1.2 }: ShapeOptions): Shape {
  const wait = /^\+(\d+)(?:ms)? /.exec(words);
  const last = / (\d+)ms$/.exec(words);
  const body = words.slice(wait?.[0].length ?? 0, last ? -last[0].length : undefined).trim();
  const points = pointsOf(body, at);
  if (!points.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))) throw new Error(`"${body}" leaves the numbers: a place in it can't be worked out.`);
  const length = points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - points[i].x, p.y - points[i].y), 0);
  const own = points.length === 1 ? TAP_MS : Math.max(LINE_MS, length / speed);
  return { t: wait ? +wait[1] : 0, d: Math.round(Math.min(LONGEST_MS, last ? Math.max(1, +last[1]) : own)), points };
}

function pointsOf(body: string, at: ShapeOptions['at']): Point[] {
  const formula = /^x ?= ?(.+?)[, ]+y ?= ?(.+?)[, ]+t ?= ?(.+?) ?\.\. ?(.+)$/.exec(body);
  if (formula) {
    const [x, y, from, to] = formula.slice(1).map(expression);
    const [a, b] = [from(0), to(0)];
    return along(STEPS * 2, (part) => { const t = a + (b - a) * part; return { x: x(t), y: y(t) }; });
  }
  const [word, ...rest] = body.split(/\s+/);
  const point = (s: string | undefined): Point => {
    const pair = new RegExp(`^(${NUM}),(${NUM})$`).exec(s ?? '');
    if (pair) return { x: +pair[1], y: +pair[2] };
    const thing = /^\d+$/.test(s ?? '') ? at?.(+s!) : undefined;
    if (!thing) throw new Error(`"${s ?? ''}" in "${body}" is no place: write x,y${at ? ' or the number of a thing on the screen' : ''}.`);
    return thing;
  };
  const size = (s: string | undefined, or?: number): number => {
    const value = s === undefined && or !== undefined ? or : Number(s ?? NaN);
    if (!Number.isFinite(value)) throw new Error(`"${body}" lacks a number.`);
    return value;
  };
  const oval = (c: Point, rx: number, ry: number, from = 0, to = 360): Point[] => along(STEPS, (part) => {
    const angle = ((from + (to - from) * part) * Math.PI) / 180;
    return { x: c.x + rx * Math.cos(angle), y: c.y + ry * Math.sin(angle) };
  });
  switch (word) {
    case 'circle': return oval(point(rest[0]), size(rest[1]), size(rest[1]));
    case 'oval': return oval(point(rest[0]), size(rest[1]), size(rest[2]));
    case 'arc': return oval(point(rest[0]), size(rest[1]), size(rest[1]), size(rest[2]), size(rest[3]));
    case 'box': {
      const [a, b] = [point(rest[0]), point(rest[1])];
      return [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }, a];
    }
    case 'fill': {
      const [a, b] = [point(rest[0]), point(rest[1])];
      const [left, right, top, bottom] = [Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.y, b.y), Math.max(a.y, b.y)];
      const rows = Math.min(150, Math.max(1, Math.ceil((bottom - top) / Math.max(1, size(rest[2], 12)))));
      return Array.from({ length: rows + 1 }, (_, row) => {
        const y = top + ((bottom - top) * row) / rows;
        const ends = [{ x: left, y }, { x: right, y }];
        return row % 2 ? ends.reverse() : ends;
      }).flat();
    }
    case 'curve': return smooth(rest.map(point));
    default: return [word, ...rest].map(point);
  }
}

const along = (steps: number, of: (part: number) => Point): Point[] => Array.from({ length: steps + 1 }, (_, i) => of(i / steps));

/** A soft line through every point (Catmull-Rom). */
function smooth(through: Point[]): Point[] {
  if (through.length < 3) return through;
  const steps = Math.max(2, Math.min(16, Math.floor(300 / through.length)));
  const line = through.slice(1).flatMap((to, i) => {
    const from = through[i];
    const [before, after] = [through[i - 1] ?? from, through[i + 2] ?? to];
    const mix = (axis: 'x' | 'y', t: number) => 0.5 * (2 * from[axis] + (to[axis] - before[axis]) * t
      + (2 * before[axis] - 5 * from[axis] + 4 * to[axis] - after[axis]) * t ** 2 + (3 * from[axis] - before[axis] - 3 * to[axis] + after[axis]) * t ** 3);
    return Array.from({ length: steps }, (_, step) => ({ x: mix('x', (step + 1) / steps), y: mix('y', (step + 1) / steps) }));
  });
  return [through[0], ...line];
}

/** A formula in t: + - * / ^, brackets, pi and the functions above. */
function expression(source: string): (t: number) => number {
  const signs = source.toLowerCase().match(/\d+(?:\.\d+)?|\.\d+|[a-z]+|[-+*/^(),]|\S/g) ?? [];
  let i = 0;
  type Of = (t: number) => number;
  const bad = () => new Error(`"${source}" can't be worked out: use t, numbers, + - * / ^ ( ), pi, ${Object.keys(FUNCTIONS).join(', ')}.`);
  const take = (sign: string) => { if (signs[i] !== sign) throw bad(); i += 1; };
  const sum = (): Of => {
    let left = product();
    while (signs[i] === '+' || signs[i] === '-') { const plus = signs[i++] === '+'; const [a, b] = [left, product()]; left = (t) => (plus ? a(t) + b(t) : a(t) - b(t)); }
    return left;
  };
  const product = (): Of => {
    let left = signed();
    for (;;) {
      const sign = signs[i];
      const joined = sign !== undefined && /^[a-z\d.(]/.test(sign); // 2t and 3(t+1) are products too
      if (sign !== '*' && sign !== '/' && !joined) return left;
      if (!joined) i += 1;
      const [a, b] = [left, signed()];
      left = sign === '/' ? (t) => a(t) / b(t) : (t) => a(t) * b(t);
    }
  };
  const signed = (): Of => {
    if (signs[i] === '-') { i += 1; const of = signed(); return (t) => -of(t); }
    if (signs[i] === '+') { i += 1; return signed(); }
    const base = single();
    if (signs[i] !== '^') return base;
    i += 1;
    const power = signed();
    return (t) => base(t) ** power(t);
  };
  const single = (): Of => {
    const sign = signs[i++];
    if (sign === undefined) throw bad();
    if (/^[\d.]/.test(sign)) { const value = Number(sign); return () => value; }
    if (sign === '(') { const of = sum(); take(')'); return of; }
    if (sign === 't') return (t) => t;
    if (sign === 'pi') return () => Math.PI;
    if (!Object.hasOwn(FUNCTIONS, sign)) throw bad();
    take('(');
    const values = [sum()];
    while (signs[i] === ',') { i += 1; values.push(sum()); }
    take(')');
    return (t) => FUNCTIONS[sign](...values.map((of) => of(t)));
  };
  const whole = sum();
  if (i !== signs.length) throw bad();
  return whole;
}
