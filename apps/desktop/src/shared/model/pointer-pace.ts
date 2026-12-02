// How fast the agent's pointer moves in the person's own style: one factor, `pace`, that multiplies every duration of
// the human motion model (pointer-motion.ts, hold-human.ts, scroll-human.ts). 1 = as fast as the
// recorded hand; 0.5 = twice as fast; clamped to 0.25–4 like the planners do.
// The factor comes from, in this order: the call itself, the person's setting `pointer.pace`, the default of the way
// the pointer travels. The ways differ because the person watches them differently: the side browser is a shared view
// (the person follows what the agent does, so the recorded speed), computer use drives the real PC many times per task
// (a click per second at the recorded speed feels slow, so twice as fast: 01.12.2026, review of PR #69 – a click is as
// quick as before the human model in 0.3.25 and keeps the hand's path).
// Owns: the defaults and the resolution order. Never: timers, input, settings storage or I/O.

export type PointerWay = 'side-browser' | 'agent-browser' | 'computer' | 'tour';

export const PACE_MIN = 0.25;
export const PACE_MAX = 4;

/**
 * Default pace per way. A click approach at 300 px to a 24 px target takes ~1240 ms at 1.0 and ~620 ms at 0.5 (the whole
 * click with dwell and press, which do not scale: ~1460 / ~840 ms; 0.3.25 took ~870 ms).
 */
export const DEFAULT_PACE: Readonly<Record<PointerWay, number>> = {
  'side-browser': 1,
  'agent-browser': 1,
  computer: 0.5,
  tour: 1,
};

const usable = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;
export const clampPace = (value: number): number => Math.min(PACE_MAX, Math.max(PACE_MIN, value));

/** The pace for one move: the call's, else the person's setting, else the way's default (never NaN, always 0.25–4). */
export function resolvePace(way: PointerWay, call?: unknown, setting?: unknown): number {
  if (usable(call)) return clampPace(call);
  if (usable(setting)) return clampPace(setting);
  return DEFAULT_PACE[way];
}
