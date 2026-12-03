import {Easing} from 'remotion';
import {ease} from '../theme';

// Logo animations are timed in seconds, never in frames, so they play the same inside a 30 fps film and as a
// 60 fps file of their own.

export const LOGO_FPS = 60;

export type EaseFn = (x: number) => number;
export type Pt = {x: number; y: number};

export const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const lerpPt = (a: Pt, b: Pt, t: number): Pt => ({x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t)});

/** Eased 0..1 progress of a move that starts at `start` and lasts `dur` (seconds). */
export const span = (t: number, start: number, dur: number, easing: EaseFn = ease): number =>
  easing(clamp01((t - start) / dur));

/** Fast out of the gate, long soft finish: rings and fades. */
export const easeOutCubic: EaseFn = (x) => 1 - Math.pow(1 - x, 3);
/**
 * The pen's two halves (owner 03.12.2026: smoother): one stroke over the apex without stopping. Up the left leg it
 * gathers speed and eases a little into the corner; down the right one it leaves the corner at that same speed (both
 * ends 0.25 / 0.3) and comes to rest at the foot. The app's loader uses the same two curves (styles/base.css).
 */
export const strokeUp: EaseFn = Easing.bezier(0.5, 0, 0.7, 0.75);
export const strokeDown: EaseFn = Easing.bezier(0.3, 0.25, 0.5, 1);
/** A soft move between two places. */
export const easeInOutSine: EaseFn = (x) => 0.5 - 0.5 * Math.cos(Math.PI * clamp01(x));
/** A landing: squash rises fast to `depth` after `peak` seconds and fades out without a rebound (no wobble). */
export const landing = (s: number, depth: number, peak = 0.05): number => (s <= 0 ? 0 : depth * (s / peak) * Math.exp(1 - s / peak));

/**
 * A damped spring from 0 to 1, let go at t = 0 (seconds). `w` is its stiffness (rad/s), `z` its damping ratio:
 * below 1 it overshoots. Smooth at any t, so it can be sampled between frames.
 */
export const settle = (t: number, w: number, z: number): number => {
  if (t <= 0) return 0;
  if (z >= 1) return 1 - Math.exp(-w * t) * (1 + w * t);
  const wd = w * Math.sqrt(1 - z * z);
  return 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + ((z * w) / wd) * Math.sin(wd * t));
};

/** The damping ratio whose first overshoot is `ratio` of the travel (0 < ratio < 1). */
export const dampingFor = (ratio: number): number => {
  const l = Math.log(ratio);
  return -l / Math.sqrt(Math.PI * Math.PI + l * l);
};

/** The stiffness at which a spring with damping `z` first reaches its target after `seconds`. */
export const stiffnessFor = (seconds: number, z: number): number => {
  const s = Math.sqrt(1 - z * z);
  return (Math.PI - Math.atan2(s, z)) / (seconds * s);
};

/** Velocity (units per second) of a path at t. */
export const velocity = (path: (t: number) => Pt, t: number): Pt => {
  const h = 1 / 480;
  const a = path(t - h);
  const b = path(t + h);
  return {x: (b.x - a.x) / (2 * h), y: (b.y - a.y) / (2 * h)};
};
