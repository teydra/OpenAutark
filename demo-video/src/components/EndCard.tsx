import React from 'react';
import {useCurrentFrame, useVideoConfig} from 'remotion';
import {prog} from '../lib/anim';
import {WORDMARK, wordmarkDotOffset} from '../lib/brand';
import {Wordmark} from './Wordmark';
import {KineticLine} from './KineticLine';
import {colors, ease, fonts} from '../theme';

export type EndCardProps = {
  tagline: string;
  line: string;
  url: string;
  tone?: 'light' | 'dark';
  startFrame?: number;
  wordmarkHeight?: number;
  /** Vertical centre of the block (default: middle of the frame). */
  centerY?: number;
  /** If set, the wordmark's orange dot appears at this frame (a SignalDot flies in first). */
  dotArriveFrame?: number;
  taglineSize?: number;
  /** false: the scene draws the word itself (LogoReveal) – the card keeps its place and draws the lines under it. */
  wordmark?: boolean;
};

/** Where everything sits, so a scene can aim a SignalDot at the wordmark's first dot. */
export const endCardLayout = (width: number, height: number, wordmarkHeight = 170, centerY?: number, taglineSize = 72) => {
  const wmW = wordmarkHeight * WORDMARK.ratio;
  const gap1 = 64;
  const gap2 = 44;
  const gap3 = 22;
  const lineH = 26;
  const urlH = 30;
  const tagH = taglineSize * 1.15;
  const total = wordmarkHeight + gap1 + tagH + gap2 + lineH + gap3 + urlH;
  const top = (centerY ?? height / 2) - total / 2;
  const wm = {left: (width - wmW) / 2, top, width: wmW, height: wordmarkHeight};
  const off = wordmarkDotOffset(wordmarkHeight);
  return {
    wordmark: wm,
    dot: {x: wm.left + off.x, y: wm.top + off.y, size: off.r * 2},
    taglineTop: top + wordmarkHeight + gap1,
    lineTop: top + wordmarkHeight + gap1 + tagH + gap2,
    urlTop: top + wordmarkHeight + gap1 + tagH + gap2 + lineH + gap3,
  };
};

export const EndCard: React.FC<EndCardProps> = ({
  tagline,
  line,
  url,
  tone = 'light',
  startFrame = 0,
  wordmarkHeight = 170,
  centerY,
  dotArriveFrame,
  taglineSize = 72,
  wordmark = true,
}) => {
  const frame = useCurrentFrame();
  const {width, height} = useVideoConfig();
  const L = endCardLayout(width, height, wordmarkHeight, centerY, taglineSize);
  const dark = tone === 'dark';
  const row = (top: number, children: React.ReactNode, delay: number) => {
    const p = prog(frame, startFrame + delay, 18, ease);
    return (
      <div style={{position: 'absolute', left: 0, width, top, display: 'flex', justifyContent: 'center', opacity: p, transform: `translateY(${(1 - p) * 14}px)`}}>
        {children}
      </div>
    );
  };
  return (
    <div style={{position: 'absolute', inset: 0}}>
      {wordmark ? (
        <div style={{position: 'absolute', left: L.wordmark.left, top: L.wordmark.top}}>
          <Wordmark height={wordmarkHeight} tone={tone} animate startFrame={startFrame} dotFromFrame={dotArriveFrame} />
        </div>
      ) : null}
      <div style={{position: 'absolute', left: 0, width, top: L.taglineTop, display: 'flex', justifyContent: 'center'}}>
        <KineticLine text={tagline} fontSize={taglineSize} align="center" color={dark ? colors.moon : colors.ink} startFrame={startFrame + 26} />
      </div>
      {row(
        L.lineTop,
        <span style={{fontFamily: fonts.mono, fontSize: 24, letterSpacing: '0.14em', textTransform: 'uppercase', color: dark ? colors.moon2 : colors.ink3, whiteSpace: 'nowrap'}}>{line}</span>,
        46,
      )}
      {row(
        L.urlTop,
        <span style={{fontFamily: fonts.mono, fontWeight: 500, fontSize: 28, letterSpacing: '0.08em', color: dark ? colors.moon : colors.ink, whiteSpace: 'nowrap'}}>{url}</span>,
        58,
      )}
    </div>
  );
};
