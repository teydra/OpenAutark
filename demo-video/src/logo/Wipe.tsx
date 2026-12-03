import React from 'react';
import {MARK_DOT, MARK_PATH} from '../lib/brand';
import {easeIO} from '../theme';
import {clamp01, settle, span, stiffnessFor} from './motion';
import {logoColors, MARK_CENTER, MARK_SPAN, Stage, useLogoTime, useView, type LogoProps} from './Stage';

/**
 * 5 · Wipe (2.5 s) – the transition. The dot appears, draws a breath, swells until the whole frame is orange, then
 * pulls back into its place – and the A is standing there. The frame is fully orange from 0.78 s to 1.11 s: cut
 * there to switch scenes. Rendered without background (WebM with transparency) it lies over any footage.
 * For: cuts between scenes, chapter changes, social clips.
 */
export const WIPE_SECONDS = 2.5;

const GROW = [0.34, 0.58] as const;
const FULL_UNTIL = 1.05;
const BACK_Z = 0.7; // lands with a small dip, never a visible shrink
const BACK_W = stiffnessFor(0.5, BACK_Z);

export const Wipe: React.FC<LogoProps> = ({theme = 'light', background = true}) => {
  const t = useLogoTime();
  const c = logoColors(theme);
  const view = useView(MARK_CENTER, MARK_SPAN);
  const x = MARK_DOT.cx;
  const y = MARK_DOT.cy;
  const r0 = MARK_DOT.r;
  // A quarter past the frame's farthest corner, so the frame stays fully orange for a moment on either side of the turn.
  const corner = Math.max(...[view.x, view.x + view.w].flatMap((cx) => [view.y, view.y + view.h].map((cy) => Math.hypot(cx - x, cy - y))));
  const full = corner * 1.25;

  // Size is eased as a power of the full size, so the swell and the pull back read as an even camera move.
  const pop = settle(t, 22, 0.55);
  // The breath ends exactly where the swell begins.
  const breath = 1 - 0.16 * Math.sin(Math.PI * clamp01((t - 0.16) / (GROW[0] - 0.16)));
  const exponent = t < FULL_UNTIL ? span(t, GROW[0], GROW[1], easeIO) : 1 - settle(t - FULL_UNTIL, BACK_W, BACK_Z);
  const r = r0 * pop * breath * Math.pow(full / r0, exponent);

  const markShown = t >= GROW[0] + GROW[1];
  const settleIn = 1 + 0.05 * (1 - span(t, FULL_UNTIL, 0.9));

  return (
    <Stage view={view} bg={background ? c.bg : null}>
      {markShown ? (
        <path
          d={MARK_PATH}
          fill={c.ink}
          transform={`translate(${MARK_CENTER.x} ${MARK_CENTER.y}) scale(${settleIn}) translate(${-MARK_CENTER.x} ${-MARK_CENTER.y})`}
        />
      ) : null}
      {r > 0.001 ? <circle cx={x} cy={y} r={r} fill={c.dot} /> : null}
    </Stage>
  );
};
