import React from 'react';
import {useCurrentFrame} from 'remotion';
import {MARK_DOT, MARK_PATH, WORDMARK} from '../lib/brand';
import {prog} from '../lib/anim';
import {colors, ease} from '../theme';

export type WordmarkProps = {
  /** Rendered height in px (width follows the logo's aspect). */
  height?: number;
  /** 'light' = ink on paper, 'dark' = paper on night. */
  tone?: 'light' | 'dark';
  /** Reveal letter by letter (ease, 2-frame stagger). */
  animate?: boolean;
  startFrame?: number;
  /** The first Λ's orange dot shows from this frame (so a SignalDot can fly in first). Default: with its letter. */
  dotFromFrame?: number;
};

export const Wordmark: React.FC<WordmarkProps> = ({
  height = 120,
  tone = 'light',
  animate = false,
  startFrame = 0,
  dotFromFrame,
}) => {
  const frame = useCurrentFrame();
  const ink = tone === 'light' ? colors.ink : colors.paper;
  const S = WORDMARK.markScale;
  return (
    <svg
      width={height * WORDMARK.ratio}
      height={height}
      viewBox={`0 ${WORDMARK.viewTop} ${WORDMARK.width} ${WORDMARK.viewHeight}`}
      style={{overflow: 'visible', display: 'block'}}
    >
      {WORDMARK.items.map((it) => {
        const p = animate ? prog(frame, startFrame + it.index * 2, 16, ease) : 1;
        const style = {opacity: p, transform: `translateY(${(1 - p) * 60}px)`};
        if (it.kind === 'glyph') {
          // The animation's CSS transform sits on the wrapper: on the path itself it would replace the
          // translate attribute and stack every letter at x = 0.
          return (
            <g key={it.index} style={style}>
              <path d={it.d} fill={ink} transform={`translate(${it.x.toFixed(1)} 0)`} />
            </g>
          );
        }
        const hideDot = it.index === 0 && dotFromFrame !== undefined;
        return (
          <g key={it.index} style={style}>
            <g transform={`translate(${(it.x + WORDMARK.markSide).toFixed(1)} 0) scale(${S.toFixed(4)}) translate(-12 -50)`}>
              <path d={MARK_PATH} fill={ink} />
              {hideDot ? null : (
                <circle cx={MARK_DOT.cx} cy={MARK_DOT.cy} r={MARK_DOT.r} fill={it.index === 0 ? colors.signal : ink} />
              )}
            </g>
          </g>
        );
      })}
      {dotFromFrame !== undefined && frame >= dotFromFrame ? (
        <circle cx={WORDMARK.dot.x} cy={WORDMARK.dot.y} r={WORDMARK.dot.r} fill={colors.signal} />
      ) : null}
    </svg>
  );
};
