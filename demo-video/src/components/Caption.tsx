import React from 'react';
import {useCurrentFrame, useVideoConfig} from 'remotion';
import {prog} from '../lib/anim';
import {getSafeArea} from '../lib/safeArea';
import {colors, ease, fonts, radii} from '../theme';

export type CaptionItem = {from: number; to: number; text: string};

export type CaptionProps = {
  captions: CaptionItem[];
  /** px; 42 at 1080p. */
  fontSize?: number;
};

/** Burned-in caption: bottom of the safe area, max two lines. */
export const Caption: React.FC<CaptionProps> = ({captions, fontSize}) => {
  const frame = useCurrentFrame();
  const {width, height} = useVideoConfig();
  const safe = getSafeArea(width, height);
  const fs = fontSize ?? 42 * (Math.min(width, height) / 1080);
  const active = captions.find((c) => frame >= c.from && frame < c.to);
  if (!active) return null;
  const inP = prog(frame, active.from, 8, ease);
  const outP = prog(frame, active.to - 8, 8, (x) => x);
  const opacity = inP * (1 - outP);
  return (
    <div
      style={{
        position: 'absolute',
        left: safe.left,
        right: safe.right,
        bottom: safe.bottom + (safe.vertical ? 12 : 24),
        display: 'flex',
        justifyContent: 'center',
        opacity,
        transform: `translateY(${(1 - inP) * 12}px)`,
      }}
    >
      <div
        style={{
          maxWidth: safe.width * 0.86,
          padding: `${fs * 0.32}px ${fs * 0.6}px`,
          borderRadius: radii.card,
          background: 'rgba(11,11,12,.82)',
          color: colors.paper,
          fontFamily: fonts.sans,
          fontWeight: 500,
          fontSize: fs,
          lineHeight: 1.22,
          letterSpacing: '-0.015em',
          textAlign: 'center',
          display: '-webkit-box',
          WebkitBoxOrient: 'vertical',
          WebkitLineClamp: 2,
          overflow: 'hidden',
        }}
      >
        {active.text}
      </div>
    </div>
  );
};
