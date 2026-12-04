import React from 'react';
import {MARK_DOT, MARK_PATH, WORDMARK} from '../lib/brand';
import {easeIO} from '../theme';
import {lerp, settle, span} from './motion';
import {logoColors, MARK_SPAN, Stage, useLogoTime, useSvgId, useView, type LogoProps} from './Stage';

/**
 * 4 · Lockup (3.5 s) – the name. The mark appears large (dot first, the Λ rises around it), then shrinks and slides
 * left until it is the first A of the word, and U·T·A·R·K rise out of the baseline beside it.
 * For: intros that need the name, end cards, the start of a talk, the README.
 */
export const LOCKUP_SECONDS = 3.5;

// Everything here is in the wordmark's units: baseline at y = 0, capitals 710 tall, the Λ is the first letter.
const S = WORDMARK.markScale;
const SIDE = WORDMARK.markSide;
const CAP = 38 * S;
const LEFT = SIDE;
const RIGHT = WORDMARK.width - 20;
const CENTER = {x: (LEFT + RIGHT) / 2, y: -CAP / 2};
/** The word takes 66 % of the frame's short side. */
const SPAN = (RIGHT - LEFT) / 0.66;
const MARK_MID = {x: SIDE + 20 * S, y: -CAP / 2};
/** How much larger the mark starts: as large as in the other logo animations. */
const K0 = ((38 / MARK_SPAN) * SPAN) / CAP;

const RISE = [0.1, 0.5] as const;
const MOVE = [0.85, 0.8] as const;
const LETTERS = 1.36;
const STAGGER = 0.07;
const LETTER_RISE = 0.5;

/** The view every Lockup frame is drawn in (wordmark units), so a scene can place the word exactly (LogoReveal). */
export const LOCKUP_VIEW = {center: CENTER, span: SPAN};
/** When the last letter has risen and the word rests. */
export const LOCKUP_REST_AT = LETTERS + (WORDMARK.items.length - 2) * STAGGER + LETTER_RISE;

export const Lockup: React.FC<LogoProps> = ({theme = 'light', background = true}) => {
  const t = useLogoTime();
  const c = logoColors(theme);
  const view = useView(CENTER, SPAN);
  const markClip = useSvgId('lockup-mark-baseline');
  const wordClip = useSvgId('lockup-baseline');

  const pop = settle(t, 20, 0.62);
  const lift = (1 - span(t, RISE[0], RISE[1])) * 40;
  const m = span(t, MOVE[0], MOVE[1], easeIO);
  const k = Math.pow(K0, 1 - m);
  const at = {x: lerp(CENTER.x, MARK_MID.x, m), y: CENTER.y};

  return (
    <Stage view={view} bg={background ? c.bg : null}>
      <defs>
        <clipPath id={markClip}>
          <rect x={-60} y={-60} width={184} height={110} />
        </clipPath>
        <clipPath id={wordClip}>
          <rect x={view.x} y={view.y} width={view.w} height={-view.y + 4} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${wordClip})`}>
        {WORDMARK.items
          .filter((it) => it.index > 0)
          .map((it, i) => {
            const drop = (1 - span(t, LETTERS + i * STAGGER, LETTER_RISE)) * 780;
            if (it.kind === 'glyph') {
              return <path key={it.index} d={it.d} fill={c.ink} transform={`translate(${it.x.toFixed(1)} ${drop.toFixed(2)})`} />;
            }
            return (
              <g key={it.index} transform={`translate(${(it.x + SIDE).toFixed(1)} ${drop.toFixed(2)}) scale(${S.toFixed(4)}) translate(-12 -50)`}>
                <path d={MARK_PATH} fill={c.ink} />
                <circle cx={MARK_DOT.cx} cy={MARK_DOT.cy} r={MARK_DOT.r} fill={c.ink} />
              </g>
            );
          })}
      </g>
      <g transform={`translate(${at.x} ${at.y}) scale(${k}) translate(${-MARK_MID.x} ${-MARK_MID.y})`}>
        <g transform={`translate(${SIDE} 0) scale(${S.toFixed(4)}) translate(-12 -50)`}>
          <g clipPath={`url(#${markClip})`}>
            <path d={MARK_PATH} fill={c.ink} transform={`translate(0 ${lift.toFixed(3)})`} />
          </g>
          {pop > 0.001 ? <circle cx={MARK_DOT.cx} cy={MARK_DOT.cy} r={MARK_DOT.r * pop} fill={c.dot} /> : null}
        </g>
      </g>
    </Stage>
  );
};
