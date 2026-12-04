import React from 'react';
import {Backdrop} from '../components/Backdrop';
import {EndCard, endCardLayout} from '../components/EndCard';
import {LogoReveal, logoRevealRestAt} from '../logo/Reveal';
import {t} from '../script';
import {SceneProps, useScene} from './useScene';

/** EndCard's tagline starts this long after its startFrame (26 frames at 30 fps). */
const TAGLINE_DELAY = 26 / 30;

/**
 * s7 "end": the logo's own motion writes the name – owner 03.12.2026: every promo film ends on Trace + Lockup (the dot
 * draws the A, takes its seat, the A becomes the first letter of AUTARK); a short cut (pace < 1, the vertical) on
 * Lockup alone. The tagline comes as the word rests, then line and URL.
 */
export const S7End: React.FC<SceneProps> = ({pace = 1}) => {
  const {width, height, tall, safe, fps} = useScene(pace);
  const wh = tall ? 150 : 170;
  const ts = tall ? 78 : 72;
  const cy = tall ? safe.cy : undefined;
  const L = endCardLayout(width, height, wh, cy, ts);
  const short = pace < 1;
  const textFrom = Math.max(0, Math.round((logoRevealRestAt(short) - TAGLINE_DELAY) * fps));
  return (
    <Backdrop variant="paper">
      <LogoReveal left={L.wordmark.left} top={L.wordmark.top} height={wh} short={short} />
      <EndCard tagline={t.s7.tagline} line={t.s7.line} url={t.s7.url} wordmarkHeight={wh} centerY={cy} taglineSize={ts} startFrame={textFrom} wordmark={false} />
    </Backdrop>
  );
};
