import React from 'react';
import {useCurrentFrame} from 'remotion';
import {prog} from '../lib/anim';
import {Avatar} from './Avatar';
import {colors, ease, fonts, radii, shadows} from '../theme';

export type ChatCardProps = {
  name: string;
  /** Mono role label under the name, e.g. "Manager". */
  role?: string;
  initials?: string;
  avatarIndex?: number;
  human?: boolean;
  message: string;
  startFrame?: number;
  width?: number;
  /** Typing speed in characters per second. */
  cps?: number;
  /** Show a shimmering "working…" line once the message is typed. */
  working?: boolean;
  workingLabel?: string;
  fontSize?: number;
};

export const ChatCard: React.FC<ChatCardProps> = ({
  name,
  role,
  initials,
  avatarIndex = 0,
  human = false,
  message,
  startFrame = 0,
  width = 760,
  cps = 35,
  working = false,
  workingLabel = 'Working…',
  fontSize = 30,
}) => {
  const frame = useCurrentFrame();
  const enter = prog(frame, startFrame, 18, ease);
  const typeStart = startFrame + 12;
  const typed = Math.max(0, Math.min(message.length, Math.floor(((frame - typeStart) * cps) / 30)));
  const done = typed >= message.length;
  const caretOn = !done || Math.floor(frame / 15) % 2 === 0;
  const doneAt = typeStart + (message.length * 30) / cps;
  const shimmer = ((frame * 5) % 260) - 60;
  return (
    <div
      style={{
        width,
        boxSizing: 'border-box',
        padding: 26,
        background: colors.white,
        border: `1px solid ${colors.line}`,
        borderRadius: radii.card,
        boxShadow: shadows.card,
        opacity: enter,
        transform: `translateY(${(1 - enter) * 20}px)`,
        fontFamily: fonts.sans,
      }}
    >
      <div style={{display: 'flex', alignItems: 'center', gap: 16}}>
        <Avatar initials={initials ?? name.slice(0, 1)} index={avatarIndex} human={human} size={56} />
        <div>
          <div style={{fontSize: 26, fontWeight: 600, letterSpacing: '-0.02em', color: colors.ink}}>{name}</div>
          {role ? (
            <div style={{fontFamily: fonts.mono, fontSize: 15, letterSpacing: '0.14em', textTransform: 'uppercase', color: colors.ink3}}>
              {role}
            </div>
          ) : null}
        </div>
      </div>
      <div style={{marginTop: 18, fontSize, lineHeight: 1.35, letterSpacing: '-0.015em', color: colors.ink}}>
        <span>{message.slice(0, typed)}</span>
        <span
          style={{
            display: 'inline-block',
            width: 3,
            height: fontSize * 0.95,
            marginLeft: 2,
            verticalAlign: '-0.12em',
            background: colors.signal,
            opacity: caretOn && enter > 0.5 ? 0.85 : 0,
            borderRadius: 2,
          }}
        />
        <span style={{opacity: 0}}>{message.slice(typed)}</span>
      </div>
      {working ? (
        <div style={{marginTop: 18, opacity: prog(frame, doneAt, 12, ease)}}>
          <div style={{fontFamily: fonts.mono, fontSize: 15, letterSpacing: '0.14em', textTransform: 'uppercase', color: colors.ink3}}>
            {workingLabel}
          </div>
          <div
            style={{
              marginTop: 10,
              height: 4,
              borderRadius: 4,
              background: `linear-gradient(90deg, ${colors.paper2} 0%, ${colors.paper2} ${shimmer - 40}px, ${colors.paper3} ${shimmer}px, ${colors.paper2} ${
                shimmer + 40
              }px, ${colors.paper2} 100%)`,
            }}
          />
        </div>
      ) : null}
    </div>
  );
};
