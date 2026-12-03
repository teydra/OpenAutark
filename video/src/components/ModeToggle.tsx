import React from 'react';
import {interpolateColors, useCurrentFrame} from 'remotion';
import {lerp, prog} from '../lib/anim';
import {colors, ease, easeIO, fonts, radii, shadows} from '../theme';

export type ModeToggleProps = {
  title: string;
  options: [string, string];
  startFrame?: number;
  /** The selection pill moves at this frame (easeIO, 18 frames). */
  switchAt?: number;
  from?: 0 | 1;
  to?: 0 | 1;
  width?: number;
};

export const ModeToggle: React.FC<ModeToggleProps> = ({title, options, startFrame = 0, switchAt = 60, from = 0, to = 1, width = 780}) => {
  const frame = useCurrentFrame();
  const enter = prog(frame, startFrame, 20, ease);
  const m = prog(frame, switchAt, 18, easeIO);
  const sel = lerp(from, to, m); // 0..1 position of the pill
  const pad = 36;
  const trackW = width - pad * 2;
  const pillW = (trackW - 12) / 2;
  const textColor = (i: number) => {
    const active = 1 - Math.min(1, Math.abs(sel - i));
    return interpolateColors(active, [0, 1], [colors.ink2, colors.paper]);
  };
  return (
    <div
      style={{
        width,
        boxSizing: 'border-box',
        padding: pad,
        background: colors.white,
        border: `1px solid ${colors.line}`,
        borderRadius: radii.panel,
        boxShadow: shadows.soft,
        opacity: enter,
        transform: `translateY(${(1 - enter) * 24}px)`,
      }}
    >
      <div style={{fontFamily: fonts.sans, fontWeight: 500, fontSize: 38, letterSpacing: '-0.035em', color: colors.ink, marginBottom: 26}}>{title}</div>
      <div style={{position: 'relative', height: 84, borderRadius: radii.pill, background: colors.paper2, padding: 6, boxSizing: 'border-box', display: 'flex'}}>
        <div
          style={{
            position: 'absolute',
            top: 6,
            left: 6 + sel * (pillW),
            width: pillW,
            height: 72,
            borderRadius: radii.pill,
            background: colors.ink,
          }}
        >
          <span style={{position: 'absolute', left: 26, top: 31, width: 10, height: 10, borderRadius: '50%', background: colors.signal}} />
        </div>
        {options.map((o, i) => (
          <div
            key={o}
            style={{
              position: 'relative',
              flex: 1,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontFamily: fonts.sans,
              fontWeight: 500,
              fontSize: 30,
              letterSpacing: '-0.02em',
              color: textColor(i),
            }}
          >
            {o}
          </div>
        ))}
      </div>
    </div>
  );
};
