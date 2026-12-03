import React from 'react';
import {Backdrop} from '../components/Backdrop';
import {EndCard, endCardLayout} from '../components/EndCard';
import {SignalDot} from '../components/SignalDot';
import {t} from '../script';
import {SceneProps, useScene} from './useScene';

/** s7 "end": the dot returns into the wordmark, then tagline, line and URL. */
export const S7End: React.FC<SceneProps> = ({pace = 1}) => {
  const {width, height, tall, safe, at} = useScene(pace);
  const wh = tall ? 150 : 170;
  const ts = tall ? 78 : 72;
  const cy = tall ? safe.cy : undefined;
  const L = endCardLayout(width, height, wh, cy, ts);
  const arrive = at(1.5);
  return (
    <Backdrop variant="paper">
      <EndCard
        tagline={t.s7.tagline}
        line={t.s7.line}
        url={t.s7.url}
        wordmarkHeight={wh}
        centerY={cy}
        taglineSize={ts}
        startFrame={at(0.3)}
        dotArriveFrame={arrive}
      />
      <SignalDot
        size={L.dot.size}
        trail
        pulse={[arrive]}
        keyframes={[
          {frame: 0, x: width + 60, y: height * 0.3},
          {frame: arrive - 8, x: L.dot.x + 140, y: L.dot.y - 120},
          {frame: arrive, x: L.dot.x, y: L.dot.y},
        ]}
        hideFrom={arrive}
      />
    </Backdrop>
  );
};
