import React from 'react';
import {MARK_DOT, MARK_PATH} from '../lib/brand';
import {clamp01, easeInOutSine, landing, lerp, lerpPt, settle, span, strokeDown, strokeUp, velocity, type Pt} from './motion';
import {Dot, logoColors, MARK_CENTER, MARK_SPAN, Stage, useLogoTime, useSvgId, useView, type LogoProps} from './Stage';

/**
 * 2 · Trace (3 s) – the signature. The dot appears alone, draws the A like a pen – up the left leg, over the top,
 * down the right leg – crouches, hops into its place and lands. The agent builds the letter, then takes its seat.
 * For: the opening of the main film, the website's first screen, presentations.
 * Owner 03.12.2026: the logo's standard motion. The desktop app's loading sign is this motion as a looping CSS animation,
 * its times 0.2 s earlier (apps/desktop/src/ui/lib/ui.tsx Spinner, styles/base.css .spinner) – change both together.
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

// Owner 03.12.2026: smoother. One stroke from the left foot over the apex to the right foot – the dot slows a little
// into the corner but never stops (strokeUp, strokeDown) – then a soft crouch while it settles, one hop, and a landing
// that squashes once and fades out without a wobble. The app's loader plays these times 0.2 s earlier (styles/base.css).
/** The stroke starts here; each leg takes HALF seconds. */
const STROKE = 0.3;
const HALF = 0.56;
const APEX_AT = STROKE + HALF;
const FOOT_AT = APEX_AT + HALF;
const CROUCH = [FOOT_AT - 0.07, 1.48] as const;
const HOP = [1.48, 1.88] as const;
const HOP_HEIGHT = 9;
const CROUCH_DEPTH = 0.14;
const FLIGHT_STRETCH = 0.08;
const LANDING_DEPTH = 0.16;

const along = (s: number): Pt => (s <= SEG ? lerpPt(P0, P1, s / SEG) : lerpPt(P1, P2, (s - SEG) / SEG));

const penAt = (t: number): number => {
  if (t < APEX_AT) return SEG * span(t, STROKE, HALF, strokeUp);
  return SEG + SEG * span(t, APEX_AT, HALF, strokeDown);
};

const home: Pt = {x: MARK_DOT.cx, y: MARK_DOT.cy};

const dotAt = (t: number): Pt => {
  if (t < HOP[0]) return along(penAt(t));
  const u = clamp01((t - HOP[0]) / (HOP[1] - HOP[0]));
  return {x: lerp(P2.x, home.x, u), y: lerp(P2.y, home.y, u) - 4 * HOP_HEIGHT * u * (1 - u)};
};

const squashAt = (t: number): number => {
  if (t < HOP[0]) return CROUCH_DEPTH * span(t, CROUCH[0], CROUCH[1] - CROUCH[0], easeInOutSine);
  if (t < HOP[1]) {
    const u = (t - HOP[0]) / (HOP[1] - HOP[0]);
    return CROUCH_DEPTH * (1 - span(t, HOP[0], 0.06, easeInOutSine)) - FLIGHT_STRETCH * Math.sin(Math.PI * u);
  }
  return landing(t - HOP[1], LANDING_DEPTH);
};

/** When the dot has landed and its squash has faded below 1 % (TraceLockup cuts to Lockup here). */
export const TRACE_SETTLED_AT = HOP[1] + 0.42;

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
  const pop = settle(t, 20, 0.62);
  // Until the dot has fully appeared, the left reveal waits 2 units short of the foot, where nothing of the leg is.
  const leftFront = EXT - 2 * (1 - Math.min(1, pop)) + s + LEAD * clamp01(s / LEAD);
  const down = s - SEG;
  const rightFront = down >= 0 ? PAST_APEX + down + LEAD * clamp01(down / LEAD) : 0;
  const drawn = t >= FOOT_AT + 0.02;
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
      <Dot x={dot.x} y={dot.y} r={MARK_DOT.r * pop} fill={c.dot} v={velocity(dotAt, t)} stretchPer={0.0007} squash={squashAt(t)} />
    </Stage>
  );
};
