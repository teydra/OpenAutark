import {interpolate} from 'remotion';
import {ease} from '../theme';

type EasingFn = (t: number) => number;

/** Progress 0..1 of an animation that starts at `start` and lasts `dur` frames. */
export const prog = (frame: number, start: number, dur: number, easing: EasingFn = ease): number =>
  interpolate(frame, [start, start + Math.max(1, dur)], [0, 1], {
    easing,
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
