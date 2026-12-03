import React from 'react';
import {interpolate, useCurrentFrame} from 'remotion';
import {prog} from '../lib/anim';
import {LogLine} from './LogLine';
import {ease} from '../theme';

export type LogStreamProps = {
  lines: string[];
  /** Frames between lines (ignored when startFrames is given). */
  perLineFrames?: number;
  startFrame?: number;
  /** Explicit start frame per line (e.g. to sync with a clock). */
  startFrames?: number[];
  /** How many lines are visible at once. */
  maxVisible?: number;
  tone?: 'light' | 'dark';
  fontSize?: number;
  width?: number;
};

const FADE_AT = [0, 1, 2, 3, 4, 5];
const FADE_TO = [1, 0.62, 0.36, 0.2, 0.1, 0];

export const LogStream: React.FC<LogStreamProps> = ({
  lines,
  perLineFrames = 40,
  startFrame = 0,
  startFrames,
  maxVisible = 4,
  tone = 'light',
  fontSize = 26,
  width = 760,
}) => {
  const frame = useCurrentFrame();
  const lineH = fontSize * 1.75;
  const starts = lines.map((_, i) => startFrames?.[i] ?? startFrame + i * perLineFrames);
  // Smooth count of lines that have arrived: each new line eases in over 14 frames.
  const count = starts.reduce((n, s) => n + prog(frame, s, 14, ease), 0);
  return (
    <div style={{position: 'relative', width, height: lineH * maxVisible, overflow: 'hidden'}}>
      {lines.map((line, i) => {
        const enter = prog(frame, starts[i], 14, ease);
        if (enter <= 0) return null;
        const age = count - 1 - i; // 0 = newest
        const opacity = enter * interpolate(Math.max(0, age), FADE_AT, FADE_TO, {extrapolateRight: 'clamp'});
        const y = (maxVisible - 1 - age) * lineH;
        return (
          <div key={i} style={{position: 'absolute', left: 0, top: 0, height: lineH, display: 'flex', alignItems: 'center', transform: `translateY(${y}px)`, opacity}}>
            <LogLine text={line} tone={tone} fontSize={fontSize} />
          </div>
        );
      })}
    </div>
  );
};


