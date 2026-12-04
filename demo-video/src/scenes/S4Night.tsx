import React from 'react';
import {useCurrentFrame} from 'remotion';
import {Backdrop} from '../components/Backdrop';
import {KineticLine} from '../components/KineticLine';
import {LogStream} from '../components/LogStream';
import {prog} from '../lib/anim';
import {colors, easeIO, fonts} from '../theme';
import {t} from '../script';
import {SceneProps, useScene} from './useScene';

const toMin = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/** s4 "night": a time-lapse clock from 23:00 to 07:00 while the log goes on quietly. (Wide only.) */
export const S4Night: React.FC<SceneProps> = ({pace = 1}) => {
  const frame = useCurrentFrame();
  const {width, at} = useScene(pace);
  const from = toMin(t.s4.clockFrom);
  let to = toMin(t.s4.clockTo);
  if (to <= from) to += 24 * 60;
  const clockStart = at(1);
  const clockLen = at(8);
  const p = prog(frame, clockStart, clockLen, easeIO);
  const minutes = Math.round(from + (to - from) * p) % (24 * 60);
  const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
  const mm = String(minutes % 60).padStart(2, '0');

  // A log line appears when the clock passes its time.
  const startFrames = t.s4.log.map((line) => {
    let lt = toMin(line.split(/\s+/)[0]);
    if (lt < from) lt += 24 * 60;
    for (let f = clockStart; f <= clockStart + clockLen; f++) {
      if (from + (to - from) * prog(f, clockStart, clockLen, easeIO) >= lt) return f;
    }
    return clockStart + clockLen;
  });

  return (
    <Backdrop variant="night" dawn={0.15 + 0.85 * p}>
      <div style={{position: 'absolute', left: 0, width, top: 130, display: 'flex', justifyContent: 'center'}}>
        <KineticLine text={t.s4.headline} fontSize={104} align="center" color={colors.moon} emphasisColor={colors.moon2} startFrame={at(0.3)} />
      </div>
      <div
        style={{
          position: 'absolute',
          left: 0,
          width,
          top: 340,
          textAlign: 'center',
          fontFamily: fonts.mono,
          fontWeight: 500,
          fontSize: 300,
          letterSpacing: '-0.04em',
          lineHeight: 1,
          color: colors.moon,
          opacity: prog(frame, at(0.5), 20),
        }}
      >
        {hh}
        <span style={{opacity: Math.floor(frame / 15) % 2 === 0 ? 1 : 0.25}}>:</span>
        {mm}
      </div>
      <div style={{position: 'absolute', left: (width - 880) / 2, top: 730}}>
        <LogStream lines={t.s4.log} startFrames={startFrames} maxVisible={4} tone="dark" fontSize={26} width={880} />
      </div>
    </Backdrop>
  );
};
