// The path of a hand: a pointer move assembled from the shapes of real moves (recordings of the person's own
// hand, normalised to distance 1), not from a formula. A move is drawn from two recorded moves of similar
// distance and target size, mixed, stretched to the duration the fitted Fitts law gives for this distance and
// target, and mirrored at random. What it keeps from the recordings: a fast opening and a slow homing tail,
// pauses between sub-movements, arcs and overshoots from the hand, with limits on exceptional excursions when scaling to another distance.
// Owns: choosing and blending the shapes, the duration, the sample times. Never: timers, input, DOM or I/O,
// and nothing tuned to pass bot checks (B-055 Q12). The data (pointer-human-data.ts) comes from the fit
// script; no recording is in it, only the normalised shapes.

import type { HumanModel, HumanTemplate } from './pointer-human-data.ts';

export interface Pt { x: number; y: number }
export interface Step extends Pt { t: number }

export interface HumanOptions {
  /** Target size in px (the geometric mean of width and height). */
  targetSize: number;
  /** Sample interval in ms. */
  stepMs: number;
  /** Multiplies the duration; 1 = the recorded hand's speed. */
  pace: number;
  /** false: no overshoot (a held drag must not pass its drop target). */
  correct: boolean;
  /** Which recorded movement family: aimed moves (default), or the hand carrying something to a drop point. */
  kind?: 'point' | 'drag';
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The Fitts duration of the family for distance D and target size W, in ms at pace 1. */
export function humanDuration(model: HumanModel, distance: number, targetSize: number): number {
  const W = Math.max(4, targetSize);
  const id = Math.log2(distance / W + 1);
  // The intercept is mostly aiming and homing time; it fades out for very short moves (no 570 ms for 2 px).
  const lead = Math.min(1, Math.pow(distance / 120, 0.7));
  return model.fitts.a * lead + model.fitts.b * id;
}

/** Catmull-Rom through uniformly spaced values, s in 0..1. */
function curve(values: readonly number[], s: number): number {
  const n = values.length - 1;
  const x = clamp(s, 0, 1) * n;
  const i = Math.min(n - 1, Math.floor(x));
  const f = x - i;
  const p0 = values[Math.max(0, i - 1)]!, p1 = values[i]!, p2 = values[i + 1]!, p3 = values[Math.min(n, i + 2)]!;
  return p1 + 0.5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0)));
}

function pick(list: readonly HumanTemplate[], distance: number, W: number, random: () => number, not?: HumanTemplate): HumanTemplate {
  const logD = Math.log(distance), id = Math.log2(distance / W + 1);
  let total = 0;
  const weights = list.map((t) => {
    if (t === not) return 0;
    const dl = (Math.log(t.D) - logD) / 0.45, di = (Math.log2(t.D / t.W + 1) - id) / 0.8;
    const w = Math.exp(-0.5 * (dl * dl + di * di)) + 1e-6;
    total += w;
    return w;
  });
  let r = random() * total;
  for (let i = 0; i < list.length; i += 1) { r -= weights[i]!; if (r <= 0) return list[i]!; }
  return list[list.length - 1]!;
}

/** The sample times 0 < t1 < … < T (ints), about every stepMs with a little jitter, the last exactly T. */
function sampleTimes(total: number, stepMs: number, random: () => number): number[] {
  const times: number[] = [];
  let t = 0;
  for (;;) {
    t = Math.round(t + stepMs + (random() - 0.5) * 4);
    if (t >= total - 1) break;
    if (!times.length || t > times[times.length - 1]!) times.push(t);
  }
  times.push(Math.round(total));
  return times;
}

/** The path from `from` to `to` (distance >= 1, both finite). The last step is exactly `to`; t only grows. */
export function humanPath(model: HumanModel, from: Pt, to: Pt, options: HumanOptions, random: () => number): Step[] {
  const dx = to.x - from.x, dy = to.y - from.y;
  const D = Math.hypot(dx, dy);
  const W = Math.max(4, options.targetSize);
  const list = options.correct ? model.templates : model.templates.filter((t) => Math.max(...t.u) <= 1.04);
  const pool = list.length >= 3 ? list : model.templates;
  const a = pick(pool, D, W, random);
  const b = pick(pool, D, W, random, a);
  // Most moves keep one recorded shape whole (overshoots and pauses stay as sharp as the hand made them); some blend two.
  const mix = random() < 0.6 ? 1 : random();
  const flip = random() < 0.5 ? -1 : 1;
  const arc = 0.85 + random() * 0.3;
  // His residual against the Fitts law stays with the shapes (k), so a slow hand stays slow.
  const k = Math.exp(mix * Math.log(a.k) + (1 - mix) * Math.log(b.k) + (random() - 0.5) * 0.12);
  const total = clamp(humanDuration(model, D, W) * k * clamp(options.pace, 0.25, 4), 60, 8000);
  const times = sampleTimes(total, options.stepMs, random);
  const nx = -dy / D, ny = dx / D;
  const shape: { t: number; u: number; w: number }[] = [];
  let cross = 0, before = 0, past = 0;
  for (const t of times) {
    const s = Math.sqrt(clamp(t / total, 0, 1));
    const u = mix * curve(a.u, s) + (1 - mix) * curve(b.u, s);
    const w = (mix * curve(a.w, s) + (1 - mix) * curve(b.w, s)) * flip * arc;
    shape.push({ t, u, w });
    cross = Math.max(cross, Math.abs(w));
    before = Math.max(before, -u);
    past = Math.max(past, u - 1);
  }
  // Scaling a template to a longer distance can turn a small correction into a detour of hundreds of pixels.
  // Leave ordinary arcs alone. For outliers scale the lateral curve and the portions outside [0,1] rather than
  // clipping individual samples to a flat edge. The timing, side of the arc, and arrival point do not change.
  const point = options.kind !== 'drag';
  const crossLimit = Math.min(0.30, 96 / D);
  const endLimit = Math.min(0.20, 64 / D);
  const crossScale = point && cross > crossLimit ? crossLimit / cross : 1;
  const beforeScale = point && before > endLimit ? endLimit / before : 1;
  const pastScale = point && past > endLimit ? endLimit / past : 1;
  const steps = shape.map(({ t, u, w }) => {
    const along = u < 0 ? u * beforeScale : u > 1 ? 1 + (u - 1) * pastScale : u;
    return { x: from.x + dx * along + nx * w * crossScale * D, y: from.y + dy * along + ny * w * crossScale * D, t };
  });
  steps[steps.length - 1] = { x: to.x, y: to.y, t: steps[steps.length - 1]!.t };
  return steps;
}

/** How long a click holds the button, in ms (the recorded median and spread). */
export function humanPressMs(model: HumanModel, random: () => number): number {
  const z = Math.sqrt(-2 * Math.log(Math.max(1e-9, random()))) * Math.cos(2 * Math.PI * random());
  return Math.round(clamp(model.press.median * Math.exp(model.press.sigmaLog * z), model.press.min, model.press.max));
}
