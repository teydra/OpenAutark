import React from 'react';
import {Sequence, useVideoConfig} from 'remotion';
import {Lockup, LOCKUP_REST_AT} from './Lockup';
import {type LogoProps, useLogoTime} from './Stage';
import {Trace} from './Trace';

/**
 * 6 · Trace + Lockup (5 s) – the dot draws the A and takes its seat (Trace), then the mark becomes the first A of the
 * word and U·T·A·R·K rise beside it (Lockup). Owner 03.12.2026: the two best ones, joined for demo films.
 * Trace ends on the mark at rest exactly where Lockup's mark waits before it moves (same size, same centre), so the cut
 * between them is invisible: at SWITCH the landing's last wobble is under 1 % and Lockup is in its still part.
 */
export const TRACE_LOCKUP_SECONDS = 5;

/** Trace until here (it landed at 1.95 s and has settled)… */
const SWITCH = 2.45;
/** …then Lockup from this moment of its own, still, 0.1 s before its mark starts to move. */
const LOCKUP_AT = 0.75;
/** When the word rests (3.84 s). */
export const TRACE_LOCKUP_REST_AT = SWITCH - LOCKUP_AT + LOCKUP_REST_AT;

export const TraceLockup: React.FC<LogoProps> = (props) => {
  const t = useLogoTime();
  const {fps} = useVideoConfig();
  if (t < SWITCH) return <Trace {...props} />;
  return (
    <Sequence from={Math.round((SWITCH - LOCKUP_AT) * fps)} layout="none">
      <Lockup {...props} />
    </Sequence>
  );
};
