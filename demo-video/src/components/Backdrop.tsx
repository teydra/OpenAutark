import React from 'react';
import {AbsoluteFill, staticFile} from 'remotion';
import {colors} from '../theme';

// Grain and glow are built only from what Remotion's in-browser renderer can draw: a repeating raster tile
// (public/textures, made by scripts/make-grain.mjs) and a centred radial gradient on a shifted layer.

export type BackdropProps = {
  variant?: 'paper' | 'night';
  /** Soft orange dawn glow at the bottom (night only). true = full, or a 0..1 intensity. */
  dawn?: boolean | number;
  /** Film grain opacity. */
  grain?: number;
  children?: React.ReactNode;
};

export const Backdrop: React.FC<BackdropProps> = ({variant = 'paper', dawn = false, grain = 0.04, children}) => {
  const night = variant === 'night';
  const dawnI = dawn === true ? 1 : dawn === false ? 0 : dawn;
  const glow = (a: number) => `rgba(255,79,0,${(a * dawnI).toFixed(3)})`;
  return (
    <AbsoluteFill style={{backgroundColor: night ? colors.night : colors.paper}}>
      {night && dawnI > 0 ? (
        // A centred gradient on a layer whose centre sits below the frame (50% / 112%) = the dawn at the bottom edge.
        <div
          style={{
            position: 'absolute',
            left: '-25%',
            width: '150%',
            top: '62%',
            height: '100%',
            backgroundImage: `radial-gradient(${glow(0.3)} 0%, ${glow(0.08)} 32%, rgba(255,79,0,0) 51%)`,
          }}
        />
      ) : null}
      <AbsoluteFill
        style={{
          backgroundImage: `url(${staticFile(night ? 'textures/grain-moon.png' : 'textures/grain-ink.png')})`,
          backgroundRepeat: 'repeat',
          backgroundSize: '256px 256px',
          opacity: grain,
          pointerEvents: 'none',
        }}
      />
      {children}
    </AbsoluteFill>
  );
};