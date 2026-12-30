// Pointer motion for the real PC pointer (B-055 Q9): turns the shared motion model
// (shared/model/pointer-motion.ts) into one helper 'path' request that replays a whole move with
// precise timing and then presses, drags or turns the wheel – so a click, a drag or a scroll over
// a point is one request, and the person moving the mouse mid-path stops it (the helper answers
// 'human_active' before anything was pressed; a drag already held is let go and reported).
// Wire format: `steps` is flat [x, y, t, x, y, t, …] in whole physical pixels and whole ms since
// the start (t never falls), at most MAX_PATH_STEPS steps (thinSteps keeps the last one exact);
// `from` is where the pointer was read before planning (the helper checks it is still there).
// Owns: the request shapes, their timing (dwell, press, double-click gap, drag holds) and the
// helper timeout for them. Never: talks to the helper, judges presence or the lease, or plans
// anything the model does not (no motion tuned to pass bot checks, B-055 Q12).

import { planDrag } from '../../shared/model/hold-human.ts';
import { planWheel } from '../../shared/model/scroll-human.ts';
import { dwellMs, freshSeed, planMotion, pressMs, thinSteps, type MotionStep, type MotionStyle, type Point } from '../../shared/model/pointer-motion.ts';
import { resolvePace } from '../../shared/model/pointer-pace.ts';

export const MAX_PATH_STEPS = 600;
/** The helper takes at most this many wheel impulses, each at most MAX_WHEEL_NOTCHES notches, over at most MAX_WHEEL_MS. */
export const MAX_WHEEL_PULSES = 200;
export const MAX_WHEEL_NOTCHES = 50;
export const MAX_WHEEL_MS = 30_000;
/**
 * The longest pause in a human wheel series at pace 1, the lead included: the recorded hand also stops to read, an agent's
 * turn need not. It scales with the pace: 75 ms at computer use's default 0.5.
 */
export const MAX_WHEEL_PAUSE_MS = 150;
/** One native notch in the recorded model's units (CSS px): the model quantizes to it, so every impulse is whole notches. */
const NATIVE_NOTCH_PX = 100;
/** A beat between arriving and pressing even for a glide (apps take the hover first; the old jump click waited 30 ms). */
const MIN_DWELL_MS = 20;
const DRAG_DOWN_MS = 60;
const DRAG_SETTLE_MS = 60;

export type PathEnd = 'none' | 'click' | 'drag' | 'wheel';
export type Button = 'left' | 'right' | 'middle';

export interface PathArgs {
  steps: number[];
  end: PathEnd;
  from?: [number, number];
  button?: Button;
  count?: number;
  pressMs?: number;
  dwellMs?: number;
  gapMs?: number;
  /** end 'drag': the path held down, from the drag's start to its end. */
  drag?: number[];
  downMs?: number;
  settleMs?: number;
  dx?: number;
  dy?: number;
  /** end 'wheel': optional impulses, flat [t, dx, dy, …] in notches, t in ms after the dwell (never falling). Without it: one request of dx, dy. */
  wheel?: number[];
}

/** A planned request: its args, the steps as planned (for the named pointers) and its length in ms. */
export interface PlannedPath { args: PathArgs; path: MotionStep[]; ms: number }

/** Flat wire steps: whole pixels, whole ms, t never falling, at most MAX_PATH_STEPS. */
export function flatSteps(steps: readonly MotionStep[]): number[] {
  const out: number[] = [];
  let last = 0;
  for (const step of thinSteps(steps, MAX_PATH_STEPS)) {
    last = Math.max(last, Math.round(step.t));
    out.push(Math.round(step.x), Math.round(step.y), last);
  }
  return out;
}

/** The same path stretched or squeezed to last `ms` (an explicit drag duration). */
export function retime(steps: readonly MotionStep[], ms: number): MotionStep[] {
  const total = steps.at(-1)?.t ?? 0;
  if (!(total > 0)) return steps.map((step, index) => ({ ...step, t: Math.round((ms * (index + 1)) / steps.length) }));
  return steps.map((step) => ({ ...step, t: Math.round((step.t * ms) / total) }));
}

const fromArg = (from: Point | undefined): { from?: [number, number] } => (from ? { from: [Math.round(from.x), Math.round(from.y)] } : {});
/** A fresh seed for every plan; tests pass one (`seed`) to get the same request again. */
const seedOf = (from: Point | undefined, to: Point, seed?: number) => seed ?? freshSeed(from, to);

/** The pace a plan gets: the person's setting, else computer use's default (human only; the other styles ignore it). */
const paceOf = (pace: number | undefined) => resolvePace('computer', pace);

/** The move from the pointer (`from`, unknown: a jump) to `to`; `pace` multiplies a human move's duration (1 = the recorded hand). */
export function approach(from: Point | undefined, to: Point, style: MotionStyle, targetSize?: number, pace?: number, seed?: number): MotionStep[] {
  return planMotion(from ?? to, to, { style, targetSize, seed: seedOf(from, to, seed), ...(style === 'human' ? { pace: paceOf(pace) } : {}) });
}

/** Move only (button 'none', a hover). */
export function movePath(from: Point | undefined, to: Point, style: MotionStyle, pace?: number): PlannedPath {
  const path = approach(from, to, style, undefined, pace);
  return { args: { steps: flatSteps(path), end: 'none', ...fromArg(from) }, path, ms: pathMs(path) };
}

/** Move, then click `count` times with the style's hold and dwell (a double click keeps the gap Windows expects). */
export function clickPath(from: Point | undefined, to: Point, style: MotionStyle, options: { button?: Button; count?: number; targetSize?: number; pace?: number; seed?: number } = {}): PlannedPath {
  const path = approach(from, to, style, options.targetSize, options.pace, options.seed);
  const seed = seedOf(from, to, options.seed);
  const args: PathArgs = {
    steps: flatSteps(path), end: 'click', ...fromArg(from), button: options.button ?? 'left', count: Math.min(3, Math.max(1, Math.round(options.count ?? 1))),
    pressMs: pressMs(style, seed), dwellMs: Math.max(MIN_DWELL_MS, dwellMs(style, seed)), gapMs: style === 'human' ? 70 + (seed % 40 + 40) % 40 : 60,
  };
  return { args, path, ms: pathMs(path) + clickMs(args) };
}

/**
 * Move, then turn the wheel (dy > 0 down, dx > 0 right; one step = one notch). In the style 'human'
 * a vertical turn becomes a recorded-style impulse series (shared/model/scroll-human.ts) of whole
 * notches that sums to dy; its first impulse follows the arrival after the model's reaction time
 * minus the approach already travelled; no pause is longer than MAX_WHEEL_PAUSE_MS × pace. Horizontal
 * turns and every other style stay one request.
 */
export function wheelPath(from: Point | undefined, to: Point, style: MotionStyle, dx: number, dy: number, pace?: number, options: { seed?: number } = {}): PlannedPath {
  const path = approach(from, to, style, undefined, pace, options.seed);
  const approachMs = pathMs(path);
  const args: PathArgs = { steps: flatSteps(path), end: 'wheel', ...fromArg(from), dx, dy, dwellMs: MIN_DWELL_MS };
  const wheel = style === 'human' && dx === 0 ? wheelPulses(dy, approachMs, seedOf(from, to, options.seed), pace) : undefined;
  if (!wheel) return { args, path, ms: approachMs + MIN_DWELL_MS };
  args.wheel = wheel;
  return { args, path, ms: approachMs + MIN_DWELL_MS + (wheel.at(-3) ?? 0) };
}

/** Impulses [t, 0, notches] after arrival, or undefined when one request does (nothing to plan, too long or too many). */
function wheelPulses(dy: number, approachMs: number, seed: number, pace: number | undefined): number[] | undefined {
  const notches = Math.round(dy);
  if (!Number.isFinite(dy) || notches === 0 || Math.abs(notches) > 5000) return undefined;
  const steps = planWheel(notches * NATIVE_NOTCH_PX, { pace: paceOf(pace), seed, notchPx: NATIVE_NOTCH_PX });
  if (!steps.length) return undefined;
  const pause = MAX_WHEEL_PAUSE_MS * paceOf(pace);
  const out: number[] = [];
  let at = Math.min(pause, Math.max(0, steps[0]!.t - approachMs));
  let previous = steps[0]!.t;
  let last = 0;
  for (const step of steps) {
    const n = Math.round(step.dy / NATIVE_NOTCH_PX);
    if (!n) continue;
    at += Math.min(pause, Math.max(0, step.t - previous));
    previous = step.t;
    last = Math.max(last, Math.round(at));
    for (let left = Math.abs(n); left > 0; left -= MAX_WHEEL_NOTCHES) out.push(last, 0, Math.sign(n) * Math.min(left, MAX_WHEEL_NOTCHES));
  }
  if (!out.length || out.length / 3 > MAX_WHEEL_PULSES || (out.at(-3) ?? 0) > MAX_WHEEL_MS) return undefined;
  return out;
}

/**
 * Move to the drag's start, press, travel to its end and let go. The held part never overshoots
 * (a drop target must not be passed); `durationMs` sets its length, else the style's (instant: the shortest
 * glide, since a jump does not drag in most apps). In the human style the held part is the recorded hand's
 * (hold-human.ts planDrag): its clock starts at the press and already holds the pause before it moves and the
 * settle before it lets go, so the helper's own down and settle pauses are 0 there (both helpers accept 0).
 * An explicit `durationMs` then stretches the whole held part, press to release, to that length.
 */
export function dragPath(pointer: Point | undefined, from: Point, to: Point, style: MotionStyle, options: { button?: Button; durationMs?: number; pace?: number; targetSize?: number; seed?: number } = {}): PlannedPath {
  const lead = approach(pointer, from, style, undefined, options.pace, options.seed);
  const dwell = Math.max(40, dwellMs(style, seedOf(pointer, from, options.seed)));
  if (style === 'human') {
    const seed = seedOf(from, to, options.seed);
    let held = planDrag(from, to, { seed, pace: paceOf(options.pace), ...(options.targetSize ? { targetSize: options.targetSize } : {}) });
    if (options.durationMs !== undefined) held = retime(held, options.durationMs);
    const args: PathArgs = {
      steps: flatSteps(lead), end: 'drag', ...fromArg(pointer), button: options.button ?? 'left', drag: flatSteps(held),
      dwellMs: dwell, downMs: 0, settleMs: 0,
    };
    return { args, path: [...lead, ...held.map((step) => ({ ...step, t: step.t + pathMs(lead) + dwell }))], ms: pathMs(lead) + dwell + pathMs(held) };
  }
  const heldStyle = style === 'instant' ? 'glide' : style;
  let held = planMotion(from, to, { style: heldStyle, correct: false, seed: seedOf(from, to, options.seed), ...(style === 'instant' ? { pace: 0.25 } : {}) });
  if (options.durationMs !== undefined) held = retime(held, options.durationMs);
  const args: PathArgs = {
    steps: flatSteps(lead), end: 'drag', ...fromArg(pointer), button: options.button ?? 'left', drag: flatSteps(held),
    dwellMs: dwell, downMs: DRAG_DOWN_MS, settleMs: DRAG_SETTLE_MS,
  };
  return { args, path: [...lead, ...held.map((step) => ({ ...step, t: step.t + pathMs(lead) + dwell + DRAG_DOWN_MS }))], ms: pathMs(lead) + dwell + DRAG_DOWN_MS + pathMs(held) + DRAG_SETTLE_MS };
}

/** A wait between arriving and pressing a drawn stroke. */
const STROKE_DWELL_MS = 30;

/** One drawn stroke (tools/draw.ts): to its first point, button down, along it at an even speed for `d` ms (one point: held that long). */
export function strokePath(pointer: Point | undefined, stroke: { d: number; points: readonly Point[] }, style: MotionStyle, options: { button?: Button; pace?: number } = {}): PlannedPath {
  const first = stroke.points[0]!;
  const lead = approach(pointer, first, style, undefined, options.pace);
  const d = Math.max(1, Math.round(stroke.d));
  const held = along(stroke.points, d);
  const args: PathArgs = {
    steps: flatSteps(lead), end: 'drag', ...fromArg(pointer), button: options.button ?? 'left', drag: flatSteps(held),
    dwellMs: STROKE_DWELL_MS, downMs: 0, settleMs: 0,
  };
  return { args, path: [...lead, ...held.map((step) => ({ ...step, t: step.t + pathMs(lead) + STROKE_DWELL_MS }))], ms: pathMs(lead) + STROKE_DWELL_MS + d };
}

/** The line through `points` with a sample about every 16 ms: a mouse reports where it passes, not only the corners. */
function along(points: readonly Point[], d: number): MotionStep[] {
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

function pathMs(path: readonly MotionStep[]): number {
  return Math.max(0, Math.round(path.at(-1)?.t ?? 0));
}

function clickMs(args: PathArgs): number {
  const count = args.count ?? 1;
  return (args.dwellMs ?? 0) + count * (args.pressMs ?? 0) + (count - 1) * (args.gapMs ?? 0);
}
