import React from 'react';
import {Backdrop} from '../components/Backdrop';
import {KineticLine} from '../components/KineticLine';
import {LogStream} from '../components/LogStream';
import {OrgConstellation, constellationLayout} from '../components/OrgConstellation';
import {SignalDot, DotKey} from '../components/SignalDot';
import {t} from '../script';
import {SceneProps, useScene} from './useScene';

/** s3 "team": the manager delegates, dots fly to agents, the log fills. */
export const S3Team: React.FC<SceneProps> = ({pace = 1}) => {
  const {tall, safe, at} = useScene(pace);
  const box = tall
    ? {left: safe.left, top: safe.top + 290, width: safe.width, height: 520}
    : {left: 940, top: 110, width: 880, height: 860};
  const {center, nodes} = constellationLayout(t.s3.agents.length, box.width, box.height);
  const abs = (p: {x: number; y: number}) => ({x: box.left + p.x, y: box.top + p.y});
  const c = abs(center);

  const leg = Math.max(9, at(0.55));
  const step = leg * 2 + at(0.15);
  const base = at(2.8);
  const keys: DotKey[] = [{frame: base - leg, x: c.x, y: c.y}];
  const pulses: number[] = [];
  nodes.forEach((n, i) => {
    const p = abs(n);
    const arrive = base + i * step + leg;
    keys.push({frame: arrive, x: p.x + 42, y: p.y - 42});
    keys.push({frame: arrive + 4, x: p.x + 42, y: p.y - 42});
    keys.push({frame: arrive + 4 + leg, x: c.x, y: c.y});
    pulses.push(arrive);
  });
  const endFrame = keys[keys.length - 1].frame;

  const logTop = tall ? box.top + box.height + 32 : 600;
  const logLeft = tall ? safe.left : 160;
  const logWidth = tall ? safe.width : 740;

  return (
    <Backdrop variant="paper">
      <div style={{position: 'absolute', left: tall ? safe.left : 160, top: tall ? safe.top + 36 : 200, width: tall ? safe.width : 720}}>
        <KineticLine text={t.s3.headline} fontSize={tall ? 118 : 120} align={tall ? 'center' : 'left'} startFrame={at(0.3)} maxWidth={tall ? safe.width : 720} />
      </div>
      <OrgConstellation manager={t.s3.manager} agents={t.s3.agents} {...box} startFrame={at(0.5)} />
      <div style={{position: 'absolute', left: logLeft, top: logTop}}>
        <LogStream lines={t.s3.log} startFrame={at(3.4)} perLineFrames={at(1.5)} maxVisible={tall ? 3 : 4} fontSize={tall ? 24 : 26} width={logWidth} />
      </div>
      <SignalDot size={26} trail pulse={pulses} keyframes={keys} hideFrom={endFrame + 8} />
    </Backdrop>
  );
};
