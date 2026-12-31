// Pointer motion paths (B-055): how an agent's mouse pointer travels to a target. One pure model is
// shared by the PC helper (runtime/computer), the browsers (CDP mouseMoved steps), the named cursors
// drawn over browsers and the feedback tour's big cursor, so every visible cursor moves the same way.
//   instant – jumps (fastest; when a caller passes it).
//   glide   – a short eased glide (Fitts' law, ≤ 300 ms, almost straight): visible, quick and cheap; when a caller passes it.
//   human   – how the person's own hand moves a mouse, assembled from recorded moves (pointer-human.ts): a fast
//             opening and a slow homing tail, pauses between sub-movements, arcs and overshoots as the hand
//             makes them. pace 1 = the recorded speed. The default
//             (owner 21.11.2026: an agent that names no motion moves like a hand; it can pass glide or instant).
// Owns: the styles, the duration rule, the path shape and its seeded noise. Never: timers, input, DOM
// or I/O (callers replay the steps), and nothing tuned to pass bot checks (B-055 Q12: those go to a person).
// Robust inputs (track D, 29.10.): a non-finite size, pace or sample interval falls back to its default,
// an unknown start (non-finite) jumps, and a non-finite target throws – a path never carries NaN.

import { POINTING } from './pointer-human-data.ts';
import { clamp, humanDuration, humanPath, humanPressMs } from './pointer-human.ts';

export type MotionStyle = 'instant' | 'glide' | 'human';
export const MOTION_STYLES: readonly MotionStyle[] = ['instant', 'glide', 'human'];
/** The style used when a call names none. */
export const DEFAULT_MOTION: MotionStyle = 'human';

export interface Point { x: number; y: number }
/** One step of a path: where the pointer is `t` ms after the move started. */
export interface MotionStep extends Point { t: number }

export interface MotionOptions {
  style: MotionStyle;
  /** Size of the target in px (Fitts' W); default 24. */
  targetSize?: number;
  /** Seed of the noise: the same seed gives the same path (tests, the tour's seekable replay). */
  seed?: number;
  /** Sample interval in ms (default 8 for human, 12 for glide). */
  stepMs?: number;
  /** Multiplies the duration (0.5 = twice as fast); clamped to 0.25–4. For human, 1 is the recorded hand's speed. */
  pace?: number;
  /** Moves may overshoot and correct (human only); false for drags: a drop target must not be passed. Default true. */
  correct?: boolean;
}

export function isMotionStyle(value: unknown): value is MotionStyle {
  return typeof value === 'string' && (MOTION_STYLES as readonly string[]).includes(value);
}

/**
 * The seed of one move: the same start and target never give the same path twice (owner 21.11.2026: "from exactly the same
 * coordinate to the same target every run takes another way"). The coordinates only stir the number; the rest is chance.
 */
export function freshSeed(from: Point | undefined, to: Point): number {
  const mix = Math.round((from?.x ?? 0) * 31 + (from?.y ?? 0) * 17 + to.x * 7 + to.y);
  return (mix + Math.floor(Math.random() * 0x7fffffff)) >>> 0;
}

/** Seeded PRNG (mulberry32): deterministic, fast, good enough for motion noise. */
export function seededRandom(seed: number): () => number {
  let a = (Math.floor(seed) >>> 0) || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A finite number, else `fallback` (NaN and ±Infinity never reach a path). */
const finiteOr = (value: number | undefined, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

/**
 * Duration of a move in ms by Fitts' law (a + b·log2(D/W + 1)) after `pace`. glide: how long planMotion's path takes.
 * human: only the base for this distance and target – humanPath also multiplies in the speed of the recorded move it
 * draws (and clamps again), so a planned hand path lasts shorter or longer; its last step's `t` is its real duration.
 */
export function motionDuration(distance: number, style: MotionStyle, targetSize = 24, pace = 1): number {
  if (style === 'instant' || !(distance >= 1) || !Number.isFinite(distance)) return 0;
  if (style === 'human') return Math.round(clamp(humanDuration(POINTING, distance, finiteOr(targetSize, 24)), 60, 8000) * clamp(finiteOr(pace, 1), 0.25, 4));
  const index = Math.log2(distance / Math.max(4, finiteOr(targetSize, 24)) + 1);
  // glide (B-081): 100 px about 180 ms, 300 px about 250 ms, 600 px about 295 ms, from about 650 px 300 ms (24 px targets)
  const ms = style === 'glide' ? Math.min(300, 60 + 50 * index) : 0;
  return Math.round(ms * clamp(finiteOr(pace, 1), 0.25, 4));
}

/** Minimum-jerk position profile: 0 → 1 with a bell-shaped speed (zero speed at both ends). */
function minJerk(tau: number): number {
  const t = clamp(tau, 0, 1);
  return t * t * t * (10 - 15 * t + 6 * t * t);
}

function bezier(a: Point, c1: Point, c2: Point, b: Point, s: number): Point {
  const u = 1 - s;
  const w0 = u * u * u, w1 = 3 * u * u * s, w2 = 3 * u * s * s, w3 = s * s * s;
  return { x: w0 * a.x + w1 * c1.x + w2 * c2.x + w3 * b.x, y: w0 * a.y + w1 * c1.y + w2 * c2.y + w3 * b.y };
}

/** One sub-movement from `a` to `b` over `ms`, starting at `t0`, with an arc of `bend` (share of the distance). */
function segment(a: Point, b: Point, t0: number, ms: number, bend: number, early: number, stepMs: number, jitter: () => number): MotionStep[] {
  const dx = b.x - a.x, dy = b.y - a.y;
  const nx = -dy, ny = dx; // perpendicular (its length is the distance)
  const c1 = { x: a.x + dx * 0.3 + nx * bend, y: a.y + dy * 0.3 + ny * bend };
  const c2 = { x: a.x + dx * 0.7 + nx * bend * 0.6, y: a.y + dy * 0.7 + ny * bend * 0.6 };
  const steps: MotionStep[] = [];
  let t = 0;
  while (t < ms) {
    t = Math.min(ms, t + stepMs + jitter());
    // early < 1 moves the speed peak forward (hands accelerate fast and home in slowly).
    const p = bezier(a, c1, c2, b, minJerk(Math.pow(t / ms, early)));
    steps.push({ x: p.x, y: p.y, t: t0 + t });
  }
  return steps;
}

/**
 * The path from `from` to `to`. Every step has t > 0, t only grows, and the last step is exactly
 * `to` (instant: that single step at t = 0). Callers move the pointer to each step at its time.
 */
export function planMotion(from: Point, to: Point, options: MotionOptions): MotionStep[] {
  if (!Number.isFinite(to.x) || !Number.isFinite(to.y)) throw new RangeError('planMotion: the target must be a finite point.');
  const style = options.style;
  // An unknown start (non-finite) cannot be travelled from: the pointer jumps.
  const distance = Number.isFinite(from.x) && Number.isFinite(from.y) ? Math.hypot(to.x - from.x, to.y - from.y) : 0;
  const total = motionDuration(distance, style, options.targetSize, options.pace);
  if (total === 0) return [{ x: to.x, y: to.y, t: 0 }];
  const random = seededRandom(finiteOr(options.seed, Math.round(from.x * 31 + from.y * 17 + to.x * 7 + to.y)));
  if (style === 'glide') {
    const stepMs = Math.max(4, finiteOr(options.stepMs, 12));
    // A faint, direction-stable arc so a glide never looks like a ruler line.
    const steps = segment(from, to, 0, total, 0.03, 1, stepMs, () => 0);
    steps[steps.length - 1] = { x: to.x, y: to.y, t: total };
    return steps;
  }
  const stepMs = Math.max(4, finiteOr(options.stepMs, 8));
  return humanPath(POINTING, from, to, {
    targetSize: Math.max(4, finiteOr(options.targetSize, 24)), stepMs, pace: finiteOr(options.pace, 1), correct: options.correct !== false,
  }, random);
}

/** How long a click holds the button down, in ms (human: the recorded hold, glide: 25, instant: 0). */
export function pressMs(style: MotionStyle, seed = 1): number {
  if (style === 'instant') return 0;
  if (style === 'glide') return 25;
  return humanPressMs(POINTING, seededRandom(seed));
}

/** The pause between arriving and pressing, in ms (human: 40–110, otherwise 0). */
export function dwellMs(style: MotionStyle, seed = 1): number {
  return style === 'human' ? Math.round(40 + seededRandom(seed + 7)() * 70) : 0;
}

/** Thins a path to at most `max` steps (keeps the last), for wires with a size budget. */
export function thinSteps(steps: readonly MotionStep[], max: number): MotionStep[] {
  max = Math.max(1, Math.floor(finiteOr(max, 1)));
  if (steps.length <= max) return [...steps];
  const out: MotionStep[] = [];
  const every = steps.length / max;
  for (let i = 1; i <= max; i += 1) out.push(steps[Math.min(steps.length - 1, Math.round(i * every) - 1)]!);
  out[out.length - 1] = steps[steps.length - 1]!;
  return out;
}

/** The line through `points` with a sample about every 16 ms: a mouse reports where it passes, not only the corners. */
export function along(points: readonly Point[], d: number): MotionStep[] {
  const lengths = points.slice(1).map((point, i) => Math.hypot(point.x - points[i]!.x, point.y - points[i]!.y));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  const out: MotionStep[] = [{ ...points[0]!, t: 0 }];
  if (!total) return [{ ...points[0]!, t: d }];
  let gone = 0;
  for (const [i, length] of lengths.entries()) {
    const from = points[i]!;
    const to = points[i + 1]!;
    const samples = Math.max(1, Math.ceil((length / total) * d / 16));
    for (let k = 1; k <= samples; k++) {
      const f = k / samples;
      out.push({ x: from.x + (to.x - from.x) * f, y: from.y + (to.y - from.y) * f, t: ((gone + length * f) / total) * d });
    }
    gone += length;
  }
  return out;
}
