import React, {createContext, useContext, useId} from 'react';
import {AbsoluteFill, useCurrentFrame, useVideoConfig} from 'remotion';
import {colors} from '../theme';
import type {Pt} from './motion';

// Every logo animation is one SVG that fills the frame. Inside an SVG the in-browser renderer draws masks, clips
// and dashes natively, so nothing here runs into its limits.

export type LogoTheme = 'light' | 'dark';

export type LogoProps = {
  /** 'light' = ink on paper, 'dark' = paper on night. */
  theme?: LogoTheme;
  /** false = no background (render as WebM with transparency to lay the logo over footage). */
  background?: boolean;
};

export const logoColors = (theme: LogoTheme) =>
  theme === 'dark'
    ? {bg: colors.night, ink: colors.paper, dot: colors.signal}
    : {bg: colors.paper, ink: colors.ink, dot: colors.signal};

/** The Λ's box is 12..52 × 12..50 in the mark's 64-unit grid; this is its centre. */
export const MARK_CENTER: Pt = {x: 32, y: 31};
/** Mark units across the frame's short side: the 38-unit-tall Λ fills about a third of it. */
export const MARK_SPAN = 120;

export type Box = {x: number; y: number; w: number; h: number};

/** A frame-sized size override, so a contact sheet can draw many small stages in one frame. */
const StageSize = createContext<{width: number; height: number} | null>(null);
export const StageSizeProvider = StageSize.Provider;

export const useStageSize = () => {
  const config = useVideoConfig();
  return useContext(StageSize) ?? {width: config.width, height: config.height};
};

/** The view centred on (cx, cy), `span` units across the short side of the frame. */
export const useView = (center: Pt, span: number): Box => {
  const {width, height} = useStageSize();
  const k = span / Math.min(width, height);
  const w = width * k;
  const h = height * k;
  return {x: center.x - w / 2, y: center.y - h / 2, w, h};
};

/** An id for a clip or mask that stays unique when several stages share one page (the contact sheet). */
export const useSvgId = (name: string): string => `${name}-${useId().replace(/[^A-Za-z0-9_-]/g, '')}`;

/** Seconds since the animation started. */
export const useLogoTime = (): number => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  return frame / fps;
};

export const Stage: React.FC<{view: Box; bg: string | null; children: React.ReactNode}> = ({view, bg, children}) => {
  const {width, height} = useStageSize();
  return (
    <AbsoluteFill>
      <svg width={width} height={height} viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`} style={{display: 'block'}}>
        {bg ? <rect x={view.x - 1} y={view.y - 1} width={view.w + 2} height={view.h + 2} fill={bg} /> : null}
        {children}
      </svg>
    </AbsoluteFill>
  );
};

export type DotProps = {
  x: number;
  y: number;
  r: number;
  fill: string;
  /** Velocity (units/s): a fast dot stretches along its path. */
  v?: Pt;
  /** Stretch per unit of speed. */
  stretchPer?: number;
  /** Squash: > 0 flatter and wider, < 0 taller. Anchored at the dot's bottom, like a ball meeting the floor. */
  squash?: number;
};

/** The orange dot. Squash and stretch keep its area, so it never looks like it grows or shrinks while it moves. */
export const Dot: React.FC<DotProps> = ({x, y, r, fill, v, stretchPer = 0, squash = 0}) => {
  if (r <= 0.001) return null;
  const speed = v ? Math.hypot(v.x, v.y) : 0;
  const k = Math.min(0.38, speed * stretchPer);
  const a = v && speed > 0.0001 ? (Math.atan2(v.y, v.x) * 180) / Math.PI : 0;
  const q = Math.max(-0.4, Math.min(0.4, squash));
  const sy = 1 / (1 + q);
  const cy = y + r * (1 - sy);
  const transform = [
    `translate(${x} ${cy})`,
    k > 0.001 ? `rotate(${a}) scale(${1 + k} ${1 / (1 + k)}) rotate(${-a})` : '',
    q !== 0 ? `scale(${1 + q} ${sy})` : '',
  ].join(' ');
  return <circle r={r} fill={fill} transform={transform} />;
};

/** A ring that goes out from the dot once and fades. */
export const Ring: React.FC<{x: number; y: number; from: number; to: number; p: number; color: string; opacity?: number; width?: number}> = ({
  x,
  y,
  from,
  to,
  p,
  color,
  opacity = 0.5,
  width = 0.9,
}) => {
  if (p <= 0 || p >= 1) return null;
  return (
    <circle
      cx={x}
      cy={y}
      r={from + (to - from) * p}
      fill="none"
      stroke={color}
      strokeWidth={width * (1 - 0.65 * p)}
      opacity={opacity * Math.pow(1 - p, 1.4)}
    />
  );
};
