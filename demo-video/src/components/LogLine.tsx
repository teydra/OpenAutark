import React from 'react';
import {colors, fonts} from '../theme';

export type LogLineProps = {
  /** e.g. "09:03 mara agents.delegate → ivo ✓" (time, actor, then the action). */
  text: string;
  tone?: 'light' | 'dark';
  fontSize?: number;
};

const Arrow: React.FC<{color: string; size: number}> = ({color, size}) => (
  <svg width={size * 1.1} height={size} viewBox="0 0 18 16" style={{flex: 'none'}}>
    <path d="M1 8h14M10 3l5 5-5 5" fill="none" stroke={color} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const Check: React.FC<{size: number}> = ({size}) => (
  <svg width={size} height={size} viewBox="0 0 16 16" style={{flex: 'none'}}>
    <path d="M3 8.5 6.6 12 13 4.5" fill="none" stroke={colors.ok} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** One mono log line. → and ✓ are drawn as shapes (the web font subset has no such glyphs). */
export const LogLine: React.FC<LogLineProps> = ({text, tone = 'light', fontSize = 26}) => {
  const dark = tone === 'dark';
  const time = dark ? colors.moon3 : colors.ink3;
  const actor = dark ? colors.moon : colors.ink;
  const rest = dark ? colors.moon2 : colors.ink2;
  const tokens = text.split(/\s+/).filter(Boolean);
  return (
    <div style={{display: 'flex', alignItems: 'center', gap: fontSize * 0.7, fontFamily: fonts.mono, fontSize, whiteSpace: 'nowrap', lineHeight: 1}}>
      {tokens.map((tok, i) => {
        if (tok === '→') return <Arrow key={i} color={rest} size={fontSize * 0.8} />;
        if (tok === '✓') return <Check key={i} size={fontSize * 0.85} />;
        const color = i === 0 ? time : i === 1 ? actor : rest;
        return (
          <span key={i} style={{color, fontWeight: i === 1 ? 500 : 400}}>
            {tok}
          </span>
        );
      })}
    </div>
  );
};
