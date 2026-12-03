import React from 'react';
import {spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {MARK_DOT, MARK_PATH} from '../lib/brand';
import {prog} from '../lib/anim';
import {colors, dotSpring, ease} from '../theme';

export type MarkProps = {
  /** Rendered size (px) of the square viewBox. */
  size?: number;
  color?: string;
  dotColor?: string;
  /** 'draw': the Λ strokes on, fills, then the dot pops in. 'static': just there. */
  animate?: 'draw' | 'static';
  startFrame?: number;
};

export const Mark: React.FC<MarkProps> = ({
  size = 160,
  color = colors.ink,
  dotColor = colors.signal,
  animate = 'static',
  startFrame = 0,
}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const draw = animate === 'draw';
  const stroke = draw ? prog(frame, startFrame, 22, ease) : 1;
  const fill = draw ? prog(frame, startFrame + 18, 10, ease) : 1;
  const dot = draw ? spring({frame: frame - (startFrame + 30), fps, config: dotSpring}) : 1;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" style={{overflow: 'visible'}}>
      <path
        d={MARK_PATH}
        pathLength={1}
        fill={color}
        fillOpacity={fill}
        stroke={color}
        strokeWidth={1.1}
        strokeLinejoin="round"
        strokeDasharray={1}
        strokeDashoffset={1 - stroke}
        strokeOpacity={draw ? 1 - fill : 0}
      />
      <circle
        cx={MARK_DOT.cx}
        cy={MARK_DOT.cy}
        r={MARK_DOT.r * Math.max(0, dot)}
        fill={dotColor}
      />
    </svg>
  );
};
