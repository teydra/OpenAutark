// Fit visible held mouse gestures from recordings, not to pass bot checks.
// Pure planner: no device, I/O or timing calls. Clock zero is button down;
// release at the last step's timestamp, which includes any settling pause.
// Owns: the held paths of a drag and a swipe. Never: timers, input, DOM or I/O (B-055 Q12).
import { DRAG, SWIPE } from './hold-human-data.ts';
import type { HoldModel, HoldTemplate } from './hold-human-data.ts';
import type { Pt, Step } from './pointer-human.ts';
import { seededRandom } from './pointer-motion.ts';

export interface HoldOptions {
  pace?: number;
  seed?: number;
  stepMs?: number;
  /** Drop size in px (sqrt(width * height)); not used for swipe. */
  targetSize?: number;
  /** Effective cursor drop rectangle, after applying any grab offset. */
  targetRect?: { x: number; y: number; width: number; height: number };
}
type Rect = NonNullable<HoldOptions['targetRect']>;
type Knot = readonly [time: number, u: number, w: number];
type Family = 'drag' | 'swipe';
export type SwipeDirection = Pt | readonly [number, number];

const clamp = (value: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, value));
const sane = (value: number | undefined, fallback: number) => Number.isFinite(value) ? value! : fallback;
const finitePoint = (point: Pt) => Number.isFinite(point.x) && Number.isFinite(point.y);
const inside = (p: Pt, r: Rect) => p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;
const clampToRect = (p: Pt, r: Rect) => ({ x: clamp(p.x, r.x, r.x + r.width), y: clamp(p.y, r.y, r.y + r.height) });
const jump = (to: Pt): Step[] => [{ x: to.x, y: to.y, t: 0 }];

function validRect(rect?: Rect): rect is Rect {
  return !!rect && rect.width > 0 && rect.height > 0 &&
    [rect.x, rect.y, rect.x + rect.width, rect.y + rect.height].every(Number.isFinite);
}

function pick(templates: readonly HoldTemplate[], d: number, width: number, family: Family, rand: () => number, exclude?: HoldTemplate): HoldTemplate {
  const weights = templates.map((tpl) => {
    if (tpl === exclude) return 0;
    const relativeDistance = (Math.log(d) - Math.log(tpl.D)) / 0.5;
    const difficulty = family === 'drag' ? (Math.log2(1 + d / width) - Math.log2(1 + tpl.D / tpl.W)) / 0.85 : 0;
    return Math.exp(-0.5 * (relativeDistance ** 2 + difficulty ** 2)) + 1e-6;
  });
  let draw = rand() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < weights.length; i++) {
    const weight = weights[i]!;
    if (draw < weight) return templates[i]!;
    draw -= weight;
  }
  return templates[templates.length - 1]!;
}

function knots(template: HoldTemplate): Knot[] {
  const n = template.u.length - 1;
  // Exact-duration tail anchors replace any regular knots in the covered region.
  const tail = template.tail;
  const base: Knot[] = template.u.map((u, i) => [(i / n) ** 2, u, template.w[i]!]);
  return tail.length ? [...base.filter((p) => p[0] < tail[0]![0]), ...tail, [1, 1, 0]] : base;
}

function interp(path: readonly Knot[], tau: number): readonly [number, number] {
  let lo = 0, hi = path.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (path[mid]![0] > tau) hi = mid;
    else lo = mid;
  }
  const a = path[lo]!, b = path[hi]!;
  const mix = clamp((tau - a[0]) / (b[0] - a[0]), 0, 1);
  return [a[1] + mix * (b[1] - a[1]), a[2] + mix * (b[2] - a[2])];
}

/** Entry into the real drop area even if a straight segment crosses between samples. */
function entry(a: Pt, b: Pt, r: Rect): Pt | undefined {
  let enter = 0, exit = 1;
  for (const [start, end, lo, hi] of [[a.x, b.x, r.x, r.x + r.width], [a.y, b.y, r.y, r.y + r.height]] as const) {
    const delta = end - start;
    if (!delta) {
      if (start < lo || start > hi) return undefined;
      continue;
    }
    const p = (lo - start) / delta, q = (hi - start) / delta;
    enter = Math.max(enter, Math.min(p, q));
    exit = Math.min(exit, Math.max(p, q));
    if (enter > exit) return undefined;
  }
  return clampToRect({ x: a.x + (b.x - a.x) * enter, y: a.y + (b.y - a.y) * enter }, r);
}

function heldPlan(model: HoldModel, family: Family, from: Pt, to: Pt, options: HoldOptions): Step[] {
  if (!finitePoint(to)) throw new RangeError('held gesture: the target must be a finite point.');
  const dx = to.x - from.x, dy = to.y - from.y;
  const d = Math.hypot(dx, dy);
  if (!finitePoint(from) || !Number.isFinite(d) || d < 1) return jump(to);
  const candidate = options.targetRect;
  if (family === 'drag' && candidate && (!validRect(candidate) || !inside(to, candidate))) {
    throw new RangeError('planDrag: targetRect must contain the drag endpoint.');
  }
  const rect = family === 'drag' ? candidate : undefined;
  const width = Math.max(4, sane(options.targetSize, rect ? Math.sqrt(rect.width) * Math.sqrt(rect.height) : 24));
  const rand = seededRandom(sane(options.seed, sane(Math.round(from.x * 31 + from.y * 17 + to.x * 7 + to.y), 0)));
  const a = pick(model.templates, d, width, family, rand);
  const b = model.templates.length >= 2 ? pick(model.templates, d, width, family, rand, a) : a;
  const blend = rand() < 0.70 ? 0 : rand() * 0.5;
  const mix = (v: number, w: number) => v + blend * (w - v);
  const mirror = rand() < 0.5 ? -1 : 1;
  const A = knots(a), B = knots(b);
  const difficulty = family === 'drag' ? Math.log2(1 + d / width) : d / 100;
  // Fade pauses and intercept for sub-gesture distances. For ordinary distances
  // pace scales all phases, subject only to rounding and the bounded path budget.
  const fade = Math.min(1, Math.sqrt(d / 80));
  const residual = Math.exp(mix(Math.log(a.k), Math.log(b.k)));
  const hold = fade * mix(a.holdMs, b.holdMs);
  const settle = fade * mix(a.settleMs, b.settleMs);
  const motion = Math.max(4, (model.fitts.a * fade + model.fitts.b * difficulty) * residual);
  const base = hold + motion + settle;
  const scale = Math.min(clamp(sane(options.pace, 1), 0.25, 4), 8000 / base);
  const start = Math.round(hold * scale);
  const arrival = Math.max(start + 1, Math.round((hold + motion) * scale));
  const end = Math.max(arrival, Math.round(base * scale));
  const stepMs = clamp(Math.round(sane(options.stepMs, 8)), 4, 120);
  const times = new Set<number>();
  if (start > 0) times.add(start);
  for (let t = start + stepMs; t < arrival; t += stepMs) times.add(t);
  // Retain the terminal profile even with a coarse caller sampling interval.
  if (family === 'swipe') for (const dt of [40, 20, 8]) if (arrival - dt > start) times.add(arrival - dt);
  times.add(arrival);
  times.add(end);

  let previous = from, inRect = !!rect && inside(from, rect);
  const ux = dx / d, uy = dy / d;
  const projection = (p: Pt) => (p.x - from.x) * ux + (p.y - from.y) * uy;
  return [...times].sort((left, right) => left - right).map((t) => {
    if (t >= arrival) return { x: to.x, y: to.y, t };
    if (t <= start) return { x: from.x, y: from.y, t };
    const tau = (t - start) / (arrival - start);
    const [au, aw] = interp(A, tau), [bu, bw] = interp(B, tau);
    const u = mix(au, bu), w = mix(aw, bw) * mirror;
    let p = { x: from.x + dx * u - dy * w, y: from.y + dy * u + dx * w };
    if (!finitePoint(p)) p = { x: from.x + dx * tau, y: from.y + dy * tau };
    if (!finitePoint(p)) p = to;
    if (rect) {
      if (inRect) p = clampToRect(p, rect);
      else if (!inside(p, rect)) {
        const crossed = entry(previous, p, rect);
        if (crossed) p = crossed;
      }
    }
    // The trained forward coordinate is monotone. Clipping sideways at a real
    // drop boundary can otherwise re-introduce a backwards step.
    if (family === 'drag') {
      const forward = projection(p);
      if (forward > d) p = to;
      else if (forward + 1e-9 < projection(previous)) p = previous;
    }
    if (rect && inside(p, rect)) inRect = true;
    previous = p;
    return { x: p.x, y: p.y, t };
  });
}

/** The model-taking variants let evaluation use exactly the production planner. */
export function planDragWithModel(model: HoldModel, from: Pt, to: Pt, options: HoldOptions = {}): Step[] {
  return heldPlan(model, 'drag', from, to, options);
}
export function planDrag(from: Pt, to: Pt, options: HoldOptions = {}): Step[] {
  return planDragWithModel(DRAG, from, to, options);
}

/** Distance is the requested travel, not a minimum. The input direction may be unnormalised. */
export function planSwipeWithModel(model: HoldModel, from: Pt, direction: SwipeDirection, distance: number, options: HoldOptions = {}): Step[] {
  const vector = 'x' in direction ? direction : { x: direction[0], y: direction[1] };
  if (!finitePoint(from) || !finitePoint(vector) || !Number.isFinite(distance) || distance < 0) {
    throw new RangeError('planSwipe: start, direction and nonnegative distance must be finite.');
  }
  if (distance === 0) return jump(from);
  const max = Math.max(Math.abs(vector.x), Math.abs(vector.y));
  if (max === 0) throw new RangeError('planSwipe: nonzero travel requires a direction.');
  const x = vector.x / max, y = vector.y / max;
  const length = Math.hypot(x, y);
  const to = { x: from.x + (x / length) * distance, y: from.y + (y / length) * distance };
  return heldPlan(model, 'swipe', from, to, options);
}
export function planSwipe(from: Pt, direction: SwipeDirection, distance: number, options: HoldOptions = {}): Step[] {
  return planSwipeWithModel(SWIPE, from, direction, distance, options);
}
