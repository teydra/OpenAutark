import React from 'react';
import {useCurrentFrame} from 'remotion';
import {prog} from '../lib/anim';
import {colors, ease, fonts} from '../theme';

export type EyebrowProps = {
  text: string;
  /** Small orange dot before the label. */
  dot?: boolean;
  tone?: 'light' | 'dark';
  size?: number;
  color?: string;
  startFrame?: number;
  animate?: boolean;
};

export const Eyebrow: React.FC<EyebrowProps> = ({
  text,
  dot = false,
  tone = 'light',
  size = 20,
  color,
  startFrame = 0,
  animate = true,
}) => {
  const frame = useCurrentFrame();
  const p = animate ? prog(frame, startFrame, 16, ease) : 1;
  return (
    <div
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: size * 0.6,
        fontFamily: fonts.mono,
        fontWeight: 400,
        fontSize: size,
        letterSpacing: '0.14em',
        textTransform: 'uppercase',
        color: color ?? (tone === 'light' ? colors.ink3 : colors.moon2),
        opacity: p,
        transform: `translateY(${(1 - p) * 10}px)`,
        whiteSpace: 'nowrap',
      }}
    >
      {dot ? <span style={{width: size * 0.4, height: size * 0.4, borderRadius: '50%', background: colors.signal}} /> : null}
      {text}
    </div>
  );
};
