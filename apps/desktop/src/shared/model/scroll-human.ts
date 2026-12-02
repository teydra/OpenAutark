// Visible wheel timing in the style of the recorded hand. No timers, DOM, I/O or bot-check tuning.
// A browser pulse is not a physical detent: output dy is in CSS pixels, quantized to notchPx.
// Schedule time is relative to the task start (includes cue-to-first-wheel delay, including approach).
// Owns: the wheel schedule (times and amounts). Never: timers, DOM, input or I/O (B-055 Q12).
import { SCROLL } from './scroll-human-data.ts';

export interface WheelOptions {
  pace?: number;
  seed?: number;
  /** CSS-pixel increment of a replayable step, not an inferred hardware detent. */
  notchPx?: number;
}
export interface WheelStep { t: number; dy: number }

export interface WheelModel {
  notchPx: number;
  burstGapMs: number;
  quantiles: readonly number[];
  timing: readonly (readonly { weight: number; ms: readonly number[] }[])[];
  reactionMs: readonly number[];
  countExponent: number;
  templates: readonly {
    distance: number;
    bursts: readonly { count: number; forward: readonly number[]; reverse: readonly number[]; pauseMs: number }[];
  }[];
}

const MAX_PULSES = 10_000;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const finiteOr = (n: number | undefined, fallback: number) => typeof n === 'number' && Number.isFinite(n) ? n : fallback;
const validNotch = (n: number | undefined, fallback: number) => {
  const value = finiteOr(n, fallback);
  return value > 0 ? value : fallback;
};

function rng(seed: number): () => number {
  // Mulberry32, local so this model can run without the pointing data/import graph.
  let state = (Math.floor(seed) >>> 0) || 0x9e3779b9;
  return () => {
    let t = state = (state + 0x6d2b79f5) >>> 0;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Signed whole steps, nearest first, with exact half steps rounded away from zero. */
export function wheelNotches(totalPx: number, notchPx: number = SCROLL.notchPx): number {
  if (!Number.isFinite(totalPx) || totalPx === 0) return 0;
  const notch = validNotch(notchPx, SCROLL.notchPx);
  const count = Math.round(Math.abs(totalPx) / notch);
  if (!Number.isSafeInteger(count) || !Number.isFinite(count * notch)) {
    throw new RangeError('planWheel: distance is too large for the selected notch size.');
  }
  return count ? Math.sign(totalPx) * count : 0;
}

function at(cdf: readonly number[], fraction: number): number {
  const x = fraction * (cdf.length - 1);
  const k = Math.min(cdf.length - 2, Math.floor(x));
  return cdf[k]! + (cdf[k + 1]! - cdf[k]!) * (x - k);
}

function quantile(knots: readonly number[], values: readonly number[], u: number): number {
  let k = 0;
  while (k + 2 < knots.length && u > knots[k + 1]!) k++;
  const a = knots[k]!, b = knots[k + 1]!;
  return values[k]! + (values[k + 1]! - values[k]!) * (u - a) / (b - a);
}

/**
 * Model-injected variant for real leave-one-out evaluation. All weights and timing
 * quantiles must come from the training fold; the test fold provides only distance.
 */
export function planWheelWithModel(model: WheelModel, totalPx: number, options: WheelOptions = {}): WheelStep[] {
  const notch = validNotch(options.notchPx, model.notchPx);
  const units = wheelNotches(totalPx, notch);
  if (!units) return [];
  const n = Math.abs(units);
  const distance = Math.abs(totalPx);
  const pace = clamp(finiteOr(options.pace, 1), 0.25, 4);
  const random = rng(finiteOr(options.seed, units));
  const logDistances = model.templates.map((s) => Math.abs(Math.log(distance) - Math.log(s.distance)));
  const nearest = logDistances.reduce((a, b) => Math.min(a, b), Infinity);
  const weights = logDistances.map((d) => Math.exp(-0.5 * ((d - nearest) / 0.40) ** 2));
  let choice = random() * weights.reduce((a, b) => a + b, 0);
  let selected = 0;
  while (selected < weights.length - 1 && (choice -= weights[selected]!) > 0) selected++;
  const template = model.templates[selected]!;
  // Near distances keep correlated burst sizes, pauses and front/tail shapes;
  // longer wheels make more events, but never allocate per CSS pixel without bound.
  const templateCount = template.bursts.reduce((sum, b) => sum + b.count, 0);
  const wantedCount = templateCount * (distance / template.distance) ** model.countExponent;
  const countScale = Math.min(wantedCount, MAX_PULSES - template.bursts.length, n) / templateCount;
  const pulses: { t: number; mass: number }[] = [];
  const draw = (values: readonly number[]) => quantile(model.quantiles, values, random());
  let t = Math.max(0.01, draw(model.reactionMs));
  for (const burst of template.bursts) {
    t += burst.pauseMs;
    const count = Math.max(1, Math.round(burst.count * countScale));
    for (let j = 0; j < count; j++) {
      if (j > 0) {
        const k = Math.min(model.timing.length - 1, Math.floor((j - 1) * model.timing.length / (count - 1)));
        const lanes = model.timing[k]!;
        let u = random();
        let lane = 0;
        while (lane < lanes.length - 1 && (u -= lanes[lane]!.weight) > 0) lane++;
        t += clamp(draw(lanes[lane]!.ms), 0.01, model.burstGapMs - 0.01);
      }
      const a = j / count, b = (j + 1) / count;
      const mass = at(burst.forward, b) - at(burst.forward, a) - at(burst.reverse, b) + at(burst.reverse, a);
      pulses.push({ t: t * pace, mass });
    }
  }

  const totalMass = pulses.reduce((s, p) => s + p.mass, 0);
  // When resolution permits, reserve one unit per nonzero forward step: repeated
  // tiny tail movements remain visible. Signed shapes instead use cumulative rounding.
  const base = n >= pulses.length && pulses.every((p) => p.mass > 0) ? 1 : 0;
  const extra = pulses.map((p) => p.mass / totalMass * n - base);
  if (base) {
    for (let i = 0; i < extra.length; i++) extra[i] = Math.max(0, extra[i]!);
  }
  const totalExtra = extra.reduce((a, b) => a + b, 0);
  const steps: WheelStep[] = [];
  let done = 0, acc = 0;
  for (let i = 0; i < pulses.length; i++) {
    acc += totalExtra ? extra[i]! / totalExtra : 0;
    const next = i === pulses.length - 1 ? n : base * (i + 1) + Math.round(acc * (n - base * pulses.length));
    const dy = (next - done) * Math.sign(units) * notch;
    if (dy) steps.push({ t: pulses[i]!.t, dy });
    done = next;
  }
  return steps;
}

/** Plan wheel steps at recorded speed (pace 1), or scale all timestamps by pace. */
export function planWheel(totalPx: number, options: WheelOptions = {}): WheelStep[] {
  return planWheelWithModel(SCROLL, totalPx, options);
}
