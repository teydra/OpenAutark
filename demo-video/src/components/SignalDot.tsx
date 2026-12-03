import React from 'react';
import {spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {prog} from '../lib/anim';
import {colors, dotSpring} from '../theme';

export type DotKey = {frame: number; x: number; y: number};

export type SignalDotProps = {
  /**
   * Arrival keyframes: the dot is at (x, y) at `frame` and travels to the next keyframe with a
   * spring that settles exactly there. Repeat a position to make it rest.
   */
  keyframes: DotKey[];
  size?: number;
  color?: string;
  /** Fading ghost dots behind the moving dot. */
  trail?: boolean;
  /** Frames at which a ring expands from the dot and fades. */
  pulse?: number[];
  /** Pop in (spring scale) at the first keyframe. Default true. */
  pop?: boolean;
  /** Vanish from this frame on (quick shrink). */
  hideFrom?: number;
};

/** Position of the dot at a given frame. Exported so scenes can reuse the same path maths. */
export const dotPosition = (keys: DotKey[], frame: number, fps: number): {x: number; y: number} => {
  if (keys.length === 0) return {x: 0, y: 0};
  if (frame <= keys[0].frame) return {x: keys[0].x, y: keys[0].y};
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i];
    const b = keys[i + 1];
    if (frame >= b.frame) continue;
    const gap = b.frame - a.frame;
    const t = gap <= 0 ? 1 : spring({frame: frame - a.frame, fps, config: dotSpring, durationInFrames: gap});
    return {x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t};
  }
  const last = keys[keys.length - 1];
  return {x: last.x, y: last.y};
};

const TRAIL = 6;

export const SignalDot: React.FC<SignalDotProps> = ({
  keyframes,
  size = 22,
  color = colors.signal,
  trail = false,
  pulse = [],
  pop = true,
  hideFrom,
}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  if (keyframes.length === 0) return null;
  const first = keyframes[0].frame;
  if (frame < first && pop) return null;
  let scale = pop ? spring({frame: frame - first, fps, config: dotSpring}) : 1;
  if (hideFrom !== undefined) scale *= 1 - prog(frame, hideFrom, 3, (x) => x);
  if (scale <= 0.001) return null;
  const pos = dotPosition(keyframes, frame, fps);

  const circle = (x: number, y: number, s: number, opacity: number, key: string | number) => (
    <div
      key={key}
      style={{
        position: 'absolute',
        left: x - s / 2,
        top: y - s / 2,
        width: s,
        height: s,
        borderRadius: '50%',
        background: color,
        opacity,
      }}
    />
  );

  return (
    <div style={{position: 'absolute', inset: 0, pointerEvents: 'none'}}>
      {trail
        ? Array.from({length: TRAIL}, (_, k) => {
            const p = dotPosition(keyframes, frame - (k + 1) * 2, fps);
            return circle(p.x, p.y, size * scale * (1 - (k + 1) * 0.1), 0.32 * (1 - k / TRAIL), `t${k}`);
          })
        : null}
      {pulse.map((pf) => {
        const p = prog(frame, pf, 26, (x) => 1 - Math.pow(1 - x, 3));
        if (frame < pf || p >= 1) return null;
        const at = dotPosition(keyframes, pf, fps);
        const s = size * (1 + p * 3.6);
        return (
          <div
            key={`p${pf}`}
            style={{
              position: 'absolute',
              left: at.x - s / 2,
              top: at.y - s / 2,
              width: s,
              height: s,
              borderRadius: '50%',
              border: `2px solid ${color}`,
              opacity: 0.55 * (1 - p),
            }}
          />
        );
      })}
      {circle(pos.x, pos.y, size * scale, 1, 'dot')}
    </div>
  );
};
