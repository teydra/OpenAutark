import React from 'react';
import {Backdrop} from '../components/Backdrop';
import {OrgConstellation, constellationLayout} from '../components/OrgConstellation';
import {SignalDot, DotKey} from '../components/SignalDot';
import {FPS, loopSeconds, t} from '../script';

const BOX = {left: 210, top: 80, width: 1500, height: 920};

/**
 * Loop, 1920x1080: the constellation idles, two dots travel between agents.
 * Every motion is periodic over the clip length, so the last frame flows into the first.
 */
export const Loop: React.FC = () => {
  const total = loopSeconds * FPS;
  const {center, nodes} = constellationLayout(t.s3.agents.length, BOX.width, BOX.height);
  const abs = (p: {x: number; y: number}) => ({x: BOX.left + p.x, y: BOX.top + p.y});
  const c = abs(center);
  const n = nodes.map((p) => {
    const a = abs(p);
    return {x: a.x + 42, y: a.y - 42};
  });
  const seg = total / 6; // 40 frames at 8 s / 30 fps
  const f = (i: number) => Math.round(i * seg);
  const A: DotKey[] = [
    {frame: f(0), ...c},
    {frame: f(1), ...n[0]},
    {frame: f(2), ...c},
    {frame: f(3), ...n[2]},
    {frame: f(4), ...c},
    {frame: f(5), ...n[4]},
    {frame: f(6), ...c},
  ];
  const B: DotKey[] = [
    {frame: f(0), ...n[3]},
    {frame: f(1), ...c},
    {frame: f(2), ...n[1]},
    {frame: f(3), ...c},
    {frame: f(4), ...n[3]},
    {frame: f(5), ...c},
    {frame: f(6), ...n[3]},
  ];
  return (
    <Backdrop variant="paper">
      <OrgConstellation manager={t.s3.manager} agents={t.s3.agents} {...BOX} startFrame={-200} idle idlePeriod={total} />
      <SignalDot keyframes={A} pop={false} trail size={24} pulse={[f(1), f(3), f(5)]} />
      <SignalDot keyframes={B} pop={false} trail size={24} pulse={[f(2), f(4)]} />
    </Backdrop>
  );
};

