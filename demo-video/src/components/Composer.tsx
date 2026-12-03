import React from 'react';
import {useCurrentFrame} from 'remotion';
import {prog} from '../lib/anim';
import {colors, ease, fonts, radii, shadows} from '../theme';

export type ComposerProps = {
  left: number;
  top: number;
  width?: number;
  text: string;
  placeholder?: string;
  startFrame?: number;
  /** Typing starts here, ~35 characters/second. */
  typeFrom?: number;
  /** The send button is pressed here. */
  sendAt?: number;
  cps?: number;
};

export const COMPOSER_HEIGHT = 210;

/** Centre of the send button, for aiming a SignalDot. */
export const composerSend = (left: number, top: number, width: number) => ({x: left + width - 28 - 36, y: top + COMPOSER_HEIGHT - 28 - 36});

/** The app's message box: type, press send. */
export const Composer: React.FC<ComposerProps> = ({left, top, width = 900, text, placeholder = '', startFrame = 0, typeFrom = 20, sendAt = 90, cps = 35}) => {
  const frame = useCurrentFrame();
  const enter = prog(frame, startFrame, 20, ease);
  const typed = Math.max(0, Math.min(text.length, Math.floor(((frame - typeFrom) * cps) / 30)));
  const sent = frame >= sendAt;
  const press = 1 - 0.1 * Math.sin(Math.PI * prog(frame, sendAt - 4, 10, (x) => x));
  const caretOn = !sent && Math.floor(frame / 15) % 2 === 0;
  const dim = 1 - 0.55 * prog(frame, sendAt + 6, 14, ease);
  return (
    <div
      style={{
        position: 'absolute',
        left,
        top,
        width,
        height: COMPOSER_HEIGHT,
        boxSizing: 'border-box',
        padding: '32px 36px',
        background: colors.white,
        border: `1px solid ${colors.line}`,
        borderRadius: radii.panel,
        boxShadow: shadows.soft,
        opacity: enter,
        transform: `translateY(${(1 - enter) * 24}px)`,
        fontFamily: fonts.sans,
      }}
    >
      <div style={{fontSize: 40, lineHeight: 1.25, letterSpacing: '-0.025em', color: colors.ink, opacity: dim, paddingRight: 90}}>
        {typed === 0 && !sent ? <span style={{color: colors.ink3}}>{placeholder}</span> : null}
        <span>{text.slice(0, typed)}</span>
        <span style={{display: 'inline-block', width: 3, height: 38, marginLeft: 2, verticalAlign: '-0.1em', background: colors.signal, borderRadius: 2, opacity: caretOn ? 0.85 : 0}} />
      </div>
      <div
        style={{
          position: 'absolute',
          right: 28,
          bottom: 28,
          width: 72,
          height: 72,
          borderRadius: '50%',
          background: colors.ink,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          transform: `scale(${press})`,
        }}
      >
        <svg width="30" height="30" viewBox="0 0 24 24">
          <path d="M12 19V6M6.5 11.5 12 6l5.5 5.5" fill="none" stroke={colors.paper} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
    </div>
  );
};
