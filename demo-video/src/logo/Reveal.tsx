import React from 'react';
import {WORDMARK} from '../lib/brand';
import {Lockup, LOCKUP_REST_AT, LOCKUP_VIEW} from './Lockup';
import {StageSizeProvider, type LogoTheme} from './Stage';
import {TraceLockup, TRACE_LOCKUP_REST_AT} from './TraceLockup';

/**
 * The films' logo moment (owner 03.12.2026): Trace + Lockup – the dot draws the A, takes its seat, the A becomes the
 * first letter of the word – or Lockup alone where a cut is short. It plays in a box placed so that the word comes to
 * rest exactly where a <Wordmark> of `height` px at (`left`, `top`) would sit, over whatever is behind it.
 */
export const LogoReveal: React.FC<{left: number; top: number; height: number; theme?: LogoTheme; short?: boolean}> = ({
  left,
  top,
  height,
  theme = 'light',
  short = false,
}) => {
  const unit = height / WORDMARK.viewHeight; // px per wordmark unit, as in <Wordmark>
  const box = LOCKUP_VIEW.span * unit;
  const x = left + LOCKUP_VIEW.center.x * unit - box / 2;
  const y = top + (LOCKUP_VIEW.center.y - WORDMARK.viewTop) * unit - box / 2;
  const Animation = short ? Lockup : TraceLockup;
  return (
    <div style={{position: 'absolute', left: x, top: y, width: box, height: box}}>
      <StageSizeProvider value={{width: box, height: box}}>
        <Animation theme={theme} background={false} />
      </StageSizeProvider>
    </div>
  );
};

/** Seconds until the word rests, for the scene's next beat. */
export const logoRevealRestAt = (short = false): number => (short ? LOCKUP_REST_AT : TRACE_LOCKUP_REST_AT);
