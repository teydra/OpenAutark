import React from 'react';
import {MARK_DOT, MARK_PATH} from '../lib/brand';
import {easeOutCubic, span} from './motion';
import {logoColors,MARK_CENTER, MARK_SPAN, Ring, Stage, useLogoTime, useView, type LogoProps} from './Stage';

/**
 * 3 · Pulse (2 s, seamless loop) – the logo at rest, alive: the dot beats once and two rings go out behind the Λ.
 * The last frame leads straight into the first, so it can loop for as long as needed.
 * For: loading and waiting screens, the website, behind a speaker, "Autark is working" moments.
 */
export const PULSE_SECONDS = 2;

// The beat is a spring's answer to one tap: it swells, dips a little under, and is still long before the loop ends.
const W = 17;
const Z = 0.42;
const WD = W * Math.sqrt(1 - Z * Z);
const T_PEAK = Math.atan2(WD, Z * W) / WD;
const PEAK = Math.exp(-Z * W * T_PEAK) * Math.sin(WD * T_PEAK);
const SWELL = 0.24;

const beat = (t: number): number => (t <= 0 ? 0 : (SWELL / PEAK) * Math.exp(-Z * W * t) * Math.sin(WD * t));

export const Pulse: React.FC<LogoProps> = ({theme = 'light', background = true}) => {
  const t = useLogoTime();
  const c = logoColors(theme);
  const view = useView(MARK_CENTER, MARK_SPAN);
  const x = MARK_DOT.cx;
  const y = MARK_DOT.cy;
  const scale = 1 + beat(t);

  return (
    <Stage view={view} bg={background ? c.bg : null}>
      <Ring x={x} y={y} from={MARK_DOT.r * 1.1} to={17} p={span(t, 0.04, 1.25, easeOutCubic)} color={c.dot} opacity={0.5} />
      <Ring x={x} y={y} from={MARK_DOT.r} to={12.5} p={span(t, 0.2, 1.1, easeOutCubic)} color={c.dot} opacity={0.3} width={0.7} />
      <path d={MARK_PATH} fill={c.ink} />
      <circle cx={x} cy={y} r={MARK_DOT.r * scale} fill={c.dot} />
    </Stage>
  );
};
