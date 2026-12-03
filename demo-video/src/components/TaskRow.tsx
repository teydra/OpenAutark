import React from 'react';
import {useCurrentFrame} from 'remotion';
import {prog} from '../lib/anim';
import {Avatar} from './Avatar';
import {avatarIndex, colors, ease, fonts, radii, shadows} from '../theme';

export type TaskRowProps = {
  title: string;
  /** Agent name (coloured square avatar) or anything else for a person (round, e.g. "You"). */
  owner: string;
  startFrame?: number;
  /** queued → working at this frame. */
  workingAt?: number;
  /** working → done at this frame. */
  doneAt?: number;
  width?: number;
  /** Title on top, chips below (for narrow columns). */
  stacked?: boolean;
  labels?: {queued: string; working: string; done: string};
};

/** Layout constants so scenes can aim a SignalDot at a row's checkbox. */
export const taskRowMetrics = (stacked: boolean) => ({
  height: stacked ? 124 : 96,
  checkboxX: 20 + 14,
  checkboxY: stacked ? 44 : 48,
});

const chipBase: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 8,
  height: 34,
  padding: '0 14px',
  borderRadius: radii.pill,
  fontFamily: fonts.mono,
  fontSize: 14,
  letterSpacing: '0.1em',
  textTransform: 'uppercase',
  whiteSpace: 'nowrap',
};

export const TaskRow: React.FC<TaskRowProps> = ({
  title,
  owner,
  startFrame = 0,
  workingAt,
  doneAt,
  width = 800,
  stacked = false,
  labels = {queued: 'Queued', working: 'Working', done: 'Done'},
}) => {
  const frame = useCurrentFrame();
  const enter = prog(frame, startFrame, 18, ease);
  const isDone = doneAt !== undefined && frame >= doneAt;
  const isWorking = !isDone && workingAt !== undefined && frame >= workingAt;
  const tick = doneAt === undefined ? 0 : prog(frame, doneAt, 12, ease);
  const since = isDone ? doneAt! : isWorking ? workingAt! : startFrame;
  const pop = 1 + 0.06 * (1 - prog(frame, since, 8, ease)) * (since > startFrame ? 1 : 0);
  const human = !(owner in avatarIndex);
  const m = taskRowMetrics(stacked);

  const status = isDone ? (
    <span style={{...chipBase, background: 'rgba(23,161,105,.14)', color: colors.okText, transform: `scale(${pop})`}}>
      <svg width="16" height="16" viewBox="0 0 16 16">
        <path d="M3 8.5 6.6 12 13 4.5" pathLength={1} fill="none" stroke={colors.ok} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={1} strokeDashoffset={1 - tick} />
      </svg>
      {labels.done}
    </span>
  ) : isWorking ? (
    <span style={{...chipBase, background: 'rgba(226,164,0,.16)', color: colors.askText, transform: `scale(${pop})`}}>
      {labels.working}
      <span style={{display: 'inline-flex', gap: 3}}>
        {[0, 1, 2].map((i) => (
          <span key={i} style={{width: 4, height: 4, borderRadius: '50%', background: colors.ask, opacity: 0.25 + 0.75 * Math.max(0, Math.sin(frame / 4 - i * 1.1))}} />
        ))}
      </span>
    </span>
  ) : (
    <span style={{...chipBase, background: colors.paper2, color: colors.ink3}}>{labels.queued}</span>
  );

  const ownerChip = (
    <span style={{display: 'inline-flex', alignItems: 'center', gap: 10, fontSize: 20, fontWeight: 500, color: colors.ink2, letterSpacing: '-0.01em'}}>
      <Avatar initials={owner.slice(0, 1)} index={avatarIndex[owner] ?? 0} human={human} size={30} />
      {owner}
    </span>
  );

  return (
    <div
      style={{
        width,
        height: m.height,
        boxSizing: 'border-box',
        padding: '0 20px',
        display: 'flex',
        alignItems: stacked ? 'flex-start' : 'center',
        flexDirection: stacked ? 'column' : 'row',
        justifyContent: stacked ? 'center' : 'flex-start',
        gap: stacked ? 14 : 20,
        background: colors.white,
        border: `1px solid ${colors.line}`,
        borderRadius: radii.card,
        boxShadow: shadows.card,
        opacity: enter,
        transform: `translateY(${(1 - enter) * 20}px)`,
        fontFamily: fonts.sans,
      }}
    >
      <div style={{display: 'flex', alignItems: 'center', gap: 20, width: '100%', minWidth: 0}}>
        <div
          style={{
            flex: 'none',
            width: 28,
            height: 28,
            borderRadius: 8,
            boxSizing: 'border-box',
            border: `2px solid ${isDone ? colors.ok : colors.line2}`,
            background: isDone ? colors.ok : 'transparent',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <svg width="16" height="16" viewBox="0 0 16 16">
            <path d="M3 8.5 6.6 12 13 4.5" pathLength={1} fill="none" stroke="#fff" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={1} strokeDashoffset={1 - tick} />
          </svg>
        </div>
        <div style={{flex: 1, minWidth: 0, fontSize: stacked ? 24 : 26, fontWeight: 500, letterSpacing: '-0.02em', color: colors.ink, opacity: isDone ? 0.62 : 1, lineHeight: 1.15}}>
          {title}
        </div>
        {stacked ? null : (
          <>
            {ownerChip}
            {status}
          </>
        )}
      </div>
      {stacked ? (
        <div style={{display: 'flex', alignItems: 'center', gap: 18, paddingLeft: 48}}>
          {ownerChip}
          {status}
        </div>
      ) : null}
    </div>
  );
};
