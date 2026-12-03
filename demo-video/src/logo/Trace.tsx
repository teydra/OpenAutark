import React from 'react';
import {MARK_DOT, MARK_PATH} from '../lib/brand';
import {clamp01, lerp, lerpPt, penEase, settle, span, velocity, type Pt} from './motion';
import {Dot, logoColors, MARK_CENTER, MARK_SPAN, Stage, useLogoTime, useSvgId, useView, type LogoProps} from './Stage';

/**
 * 2 · Trace (3 s) – the signature. The dot appears alone, draws the A like a pen – up the left leg, over the top,
 * down the right leg – crouches, hops into its place and lands. The agent builds the letter, then takes its seat.
 * For: the opening of the main film, the website's first screen, presentations.
 * Owner 03.12.2026: the logo's standard motion. The desktop app's loading sign is this motion with the same times as a
 * looping CSS animation (apps/desktop/src/ui/lib/ui.tsx Spinner, styles/base.css .spinner) – change both together.
 */
export const TRACE_SECONDS = 3;

// The pen's path runs along the middle of each leg: from the left foot over the apex to the right foot.
const P0: Pt = {x: 15.75, y: 50};
const P1: Pt = {x: 32, y: 15.6};
const P2: Pt = {x: 48.25, y: 50};
const SEG = Math.hypot(P1.x - P0.x, P1.y - P0.y);
const D1: Pt = {x: (P1.x - P0.x) / SEG, y: (P1.y - P0.y) / SEG};
const D2: Pt = {x: (P2.x - P1.x) / SEG, y: (P2.y - P1.y) / SEG};
// Each leg is revealed by a wide stroke along its pen path, a little ahead of the dot (hidden under it) and a little
// past the foot and the apex, so the corners show.
const EXT = 5;
const LEAD = 2.5;
const PAST_APEX = 8;
const at = (p: Pt, d: Pt, k: number): string => `${(p.x + d.x * k).toFixed(3)} ${(p.y + d.y * k).toFixed(3)}`;
const LEFT_BAND = `M${at(P0, D1, -EXT)} L${at(P1, D1, PAST_APEX)}`;
const RIGHT_BAND = `M${at(P1, D2, -PAST_APEX)} L${at(P2, D2, EXT)}`;
// The two halves of the Λ are split along the line from the apex's right corner through the inner notch, so the
// reveal of one leg never shows on the other ahead of the dot. The left half reaches 0.4 over the line: no seam.
const CUT_TOP: Pt = {x: 35.5, y: 12};
const CUT_NOTCH: Pt = {x: 32, y: 20.5};
const cutX = (y: number): number => CUT_TOP.x + ((CUT_NOTCH.x - CUT_TOP.x) * (y - CUT_TOP.y)) / (CUT_NOTCH.y - CUT_TOP.y);
const LEFT_HALF = `M-200 -200 L${cutX(-200) + 0.4} -200 L${cutX(300) + 0.4} 300 L-200 300Z`;
const RIGHT_HALF = `M${cutX(-200)} -200 L300 -200 L300 300 L${cutX(300)} 300Z`;

const UP = [0.3, 0.86] as const;
const DOWN = [0.9, 1.44] as const;
const CROUCH = [1.44, 1.53] as const;
const HOP = [1.53, 1.95] as const;
const HOP_HEIGHT = 9;

const along = (s: number): Pt => (s <= SEG ? lerpPt(P0, P1, s / SEG) : lerpPt(P1, P2, (s - SEG) / SEG));

const penAt = (t: number): number => {
  if (t < DOWN[0]) return SEG * span(t, UP[0], UP[1] - UP[0], penEase);
  return SEG + SEG * span(t, DOWN[0], DOWN[1] - DOWN[0], penEase);
};

const home: Pt = {x: MARK_DOT.cx, y: MARK_DOT.cy};

const dotAt = (t: number): Pt => {
  if (t < HOP[0]) return along(penAt(t));
  const u = clamp01((t - HOP[0]) / (HOP[1] - HOP[0]));
  return {x: lerp(P2.x, home.x, u), y: lerp(P2.y, home.y, u) - 4 * HOP_HEIGHT * u * (1 - u)};
};

const squashAt = (t: number): number => {
  if (t < HOP[0]) return 0.22 * span(t, CROUCH[0], CROUCH[1] - CROUCH[0]);
  if (t < HOP[1]) return 0.22 * (1 - span(t, HOP[0], 0.07)) - 0.12 * Math.sin(Math.PI * clamp01((t - HOP[0]) / (HOP[1] - HOP[0])));
  const s = t - HOP[1];
  return 0.26 * Math.exp(-7 * s) * Math.cos(19 * s);
};

export const Trace: React.FC<LogoProps> = ({theme = 'light', background = true}) => {
  const t = useLogoTime();
  const c = logoColors(theme);
  const view = useView(MARK_CENTER, MARK_SPAN);
  const ids = {
    leftHalf: useSvgId('trace-left-half'),
    rightHalf: useSvgId('trace-right-half'),
    leftBand: useSvgId('trace-left-band'),
    rightBand: useSvgId('trace-right-band'),
  };

  const s = t < HOP[0] ? penAt(t) : 2 * SEG;
  const pop = settle(t, 22, 0.5);
  // Until the dot has fully appeared, the left reveal waits 2 units short of the foot, where nothing of the leg is.
  const leftFront = EXT - 2 * (1 - Math.min(1, pop)) + s + LEAD * clamp01(s / LEAD);
  const down = s - SEG;
  const rightFront = down >= 0 ? PAST_APEX + down + LEAD * clamp01(down / LEAD) : 0;
  const drawn = t >= DOWN[1] + 0.02;
  const dot = dotAt(t);

  const band = (id: string, d: string, front: number) => (
    <mask id={id} maskUnits="userSpaceOnUse" x={view.x} y={view.y} width={view.w} height={view.h}>
      <path d={d} fill="none" stroke="#fff" strokeWidth={11} strokeDasharray={`${front.toFixed(3)} 1000`} />
    </mask>
  );

  return (
    <Stage view={view} bg={background ? c.bg : null}>
      <defs>
        <clipPath id={ids.leftHalf}>
          <path d={LEFT_HALF} />
        </clipPath>
        <clipPath id={ids.rightHalf}>
          <path d={RIGHT_HALF} />
        </clipPath>
        {band(ids.leftBand, LEFT_BAND, leftFront)}
        {band(ids.rightBand, RIGHT_BAND, rightFront)}
      </defs>
      {drawn ? (
        <path d={MARK_PATH} fill={c.ink} />
      ) : (
        <>
          <path d={MARK_PATH} fill={c.ink} clipPath={`url(#${ids.leftHalf})`} mask={`url(#${ids.leftBand})`} />
          <path d={MARK_PATH} fill={c.ink} clipPath={`url(#${ids.rightHalf})`} mask={`url(#${ids.rightBand})`} />
        </>
      )}
      <Dot x={dot.x} y={dot.y} r={MARK_DOT.r * pop} fill={c.dot} v={velocity(dotAt, t)} stretchPer={0.0012} squash={squashAt(t)} />
    </Stage>
  );
};
