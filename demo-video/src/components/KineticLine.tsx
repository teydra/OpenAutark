import React from 'react';
import {useCurrentFrame} from 'remotion';
import {prog} from '../lib/anim';
import {colors, ease, fonts} from '../theme';

export type KineticLineProps = {
  /** Text. *Asterisks* mark the emphasised phrase (Instrument Serif italic); a newline forces a line break. */
  text: string;
  fontSize?: number;
  color?: string;
  /** Colour of the emphasised phrase (default: same as color; pass colors.signal sparingly). */
  emphasisColor?: string;
  align?: 'left' | 'center' | 'right';
  startFrame?: number;
  /** Frames between words (3–4). */
  stagger?: number;
  /** Frame at which the line starts to fade out (10 frames). */
  exit?: number;
  /** Wraps automatically inside this width (px). */
  maxWidth?: number;
  /** false = fully shown, no motion (stills, thumbnails). */
  animate?: boolean;
};

type Word = {w: string; em: boolean};
const parse = (text: string): Word[] =>
  text
    .split('*')
    .flatMap((seg, i) => seg.replace(/\n/g, ' \n ').split(/[ \t]+/).filter(Boolean).map((w) => ({w, em: i % 2 === 1})));

export const KineticLine: React.FC<KineticLineProps> = ({
  text,
  fontSize = 96,
  color = colors.ink,
  emphasisColor,
  align = 'left',
  startFrame = 0,
  stagger = 4,
  exit,
  maxWidth,
  animate = true,
}) => {
  const frame = useCurrentFrame();
  const words = parse(text);
  const out = exit === undefined ? 0 : prog(frame, exit, 10, (x) => x);
  return (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: align === 'center' ? 'center' : align === 'right' ? 'flex-end' : 'flex-start',
        columnGap: fontSize * 0.25,
        rowGap: fontSize * 0.02,
        maxWidth,
        fontFamily: fonts.sans,
        fontWeight: 500,
        letterSpacing: '-0.04em',
        lineHeight: 1.06,
        fontSize,
        color,
        opacity: 1 - out,
      }}
    >
      {words.map((w, i) => {
        if (w.w === '\n') return <span key={i} style={{flexBasis: '100%', height: 0}} />;
        const p = animate ? prog(frame, startFrame + i * stagger, 14, ease) : 1;
        return (
          <span
            key={i}
            style={{
              display: 'inline-block',
              opacity: p,
              transform: `translateY(${(1 - p) * 24}px)`,
              ...(w.em
                ? {
                    fontFamily: fonts.serif,
                    fontStyle: 'italic',
                    fontWeight: 400,
                    letterSpacing: '-0.02em',
                    fontSize: fontSize * 1.1,
                    lineHeight: 0.95,
                    color: emphasisColor ?? color,
                  }
                : null),
            }}
          >
            {w.w}
          </span>
        );
      })}
    </div>
  );
};
