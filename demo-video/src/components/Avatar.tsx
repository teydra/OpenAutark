import React from 'react';
import {avatarPalette, fonts, humanAvatar} from '../theme';

export type AvatarProps = {
  initials: string;
  /** Index into the pastel palette (agents). */
  index?: number;
  /** Humans are circles, AI is square. */
  human?: boolean;
  size?: number;
};

export const Avatar: React.FC<AvatarProps> = ({initials, index = 0, human = false, size = 56}) => {
  const c = human ? humanAvatar : avatarPalette[index % avatarPalette.length];
  return (
    <div
      style={{
        width: size,
        height: size,
        flex: 'none',
        borderRadius: human ? '50%' : size * 0.28,
        background: c.bg,
        color: c.fg,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontFamily: fonts.sans,
        fontWeight: 600,
        fontSize: size * 0.38,
        letterSpacing: '-0.02em',
      }}
    >
      {initials}
    </div>
  );
};
