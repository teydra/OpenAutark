import React from 'react';
import {MARK_DOT, MARK_PATH} from '../lib/brand';
import {dampingFor, easeOutCubic, settle, span, stiffnessFor, velocity, type Pt} from './motion';
import {Dot, logoColors, MARK_CENTER, MARK_SPAN, Ring, Stage, useLogoTime, useSvgId, useView, type LogoProps} from './Stage';

/**
 * 1 · Jump (2 s) – the short sting. The Λ rises out of its baseline; the dot shoots up from below the frame,
 * in through the A's open bottom, overshoots a little, settles in its place, and one ring goes out.
 * For: the start and end of any video, social posts, the app's splash screen.
 */
export const JUMP_SECONDS = 2;

const LAUNCH = 0.3;
const FIRST_ARRIVAL = 0.24; // seconds from launch until the dot first passes its place
const OVERSHOOT = 6.5; // mark units above its place: the dot stays inside the A at the top of its jump

export const Jump: React.FC<LogoProps> = ({theme = 'light', background = true}) => {
  const t = useLogoTime();
  const c = logoColors(theme);
  const view = useView(MARK_CENTER, MARK_SPAN);
  const clip = useSvgId('jump-baseline');
  const home: Pt = {x: MARK_DOT.cx, y: MARK_DOT.cy};

  const lift = (1 - span(t, 0, 0.55)) * 40;

  const from = view.y + view.h + MARK_DOT.r * 2;
  const travel = from - home.y;
  const z = dampingFor(OVERSHOOT / travel);
  const w = stiffnessFor(FIRST_ARRIVAL, z);
  const dotAt = (s: number): Pt => ({x: home.x, y: from - travel * settle(s - LAUNCH, w, z)});
  const dot = dotAt(t);

  // The ring goes out when the dot drops back into its place.
  const ringAt = LAUNCH + FIRST_ARRIVAL + Math.PI / (w * Math.sqrt(1 - z * z));
  const ring = span(t, ringAt, 0.85, easeOutCubic);

  return (
    <Stage view={view} bg={background ? c.bg : null}>
      <defs>
        <clipPath id={clip}>
          <rect x={view.x} y={view.y} width={view.w} height={50 - view.y} />
        </clipPath>
      </defs>
      <Ring x={home.x} y={home.y} from={MARK_DOT.r} to={15.5} p={ring} color={c.dot} />
      <g clipPath={`url(#${clip})`}>
        <path d={MARK_PATH} fill={c.ink} transform={`translate(0 ${lift.toFixed(3)})`} />
      </g>
      <Dot x={dot.x} y={dot.y} r={MARK_DOT.r} fill={c.dot} v={velocity(dotAt, t)} stretchPer={0.0011} />
    </Stage>
  );
};
