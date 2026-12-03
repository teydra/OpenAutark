import React from 'react';
import {useCurrentFrame} from 'remotion';
import {lerp, prog} from '../lib/anim';
import {Avatar} from './Avatar';
import {avatarIndex, colors, ease, fonts} from '../theme';

export type ConstellationNode = {name: string; role?: string};

export type OrgConstellationProps = {
  manager: ConstellationNode;
  agents: ConstellationNode[];
  /** Box position and size (px). Nodes sit on an ellipse inside it. */
  left?: number;
  top?: number;
  width?: number;
  height?: number;
  /** Frame at which nodes start to appear. May be negative (already built). */
  startFrame?: number;
  tone?: 'light' | 'dark';
  /** Nodes drift gently (loops cleanly over `idlePeriod` frames). */
  idle?: boolean;
  idlePeriod?: number;
};

/** Node centres relative to the box, so scenes can route a SignalDot along the lines. */
export const constellationLayout = (count: number, width: number, height: number) => {
  const center = {x: width / 2, y: height / 2 - 14};
  const rx = width * 0.37;
  const ry = height * 0.3;
  const nodes = Array.from({length: count}, (_, i) => {
    const a = -Math.PI / 2 + (Math.PI * 2 * (i + 0.5)) / count;
    return {x: center.x + Math.cos(a) * rx, y: center.y + Math.sin(a) * ry};
  });
  return {center, nodes};
};

const AV = 84;
const AV_M = 112;

export const OrgConstellation: React.FC<OrgConstellationProps> = ({
  manager,
  agents,
  left = 0,
  top = 0,
  width = 900,
  height = 700,
  startFrame = 0,
  tone = 'light',
  idle = false,
  idlePeriod = 240,
}) => {
  const frame = useCurrentFrame();
  const dark = tone === 'dark';
  const {center, nodes} = constellationLayout(agents.length, width, height);
  const drift = (i: number) =>
    idle
      ? {
          x: Math.sin((frame / idlePeriod) * Math.PI * 2 + i * 1.7) * 7,
          y: Math.cos((frame / idlePeriod) * Math.PI * 2 + i * 1.1) * 7,
        }
      : {x: 0, y: 0};
  const pos = nodes.map((n, i) => ({x: n.x + drift(i + 1).x, y: n.y + drift(i + 1).y}));
  const c = {x: center.x + drift(0).x * 0.4, y: center.y + drift(0).y * 0.4};
  const nameColor = dark ? colors.moon : colors.ink;
  const roleColor = dark ? colors.moon3 : colors.ink3;

  const label = (n: ConstellationNode, size: number) => (
    <div style={{position: 'absolute', top: size / 2 + 12, left: -100, width: 200, textAlign: 'center'}}>
      <div style={{fontFamily: fonts.sans, fontWeight: 600, fontSize: 26, letterSpacing: '-0.02em', color: nameColor}}>{n.name}</div>
      {n.role ? (
        <div style={{fontFamily: fonts.mono, fontSize: 14, letterSpacing: '0.14em', textTransform: 'uppercase', color: roleColor, marginTop: 2}}>
          {n.role}
        </div>
      ) : null}
    </div>
  );

  return (
    <div style={{position: 'absolute', left, top, width, height}}>
      <svg width={width} height={height} style={{position: 'absolute', inset: 0}}>
        {pos.map((p, i) => {
          const d = prog(frame, startFrame + 12 + i * 6, 22, ease);
          return (
            <line
              key={i}
              x1={c.x}
              y1={c.y}
              x2={lerp(c.x, p.x, 1)}
              y2={lerp(c.y, p.y, 1)}
              pathLength={1}
              strokeDasharray={1}
              strokeDashoffset={1 - d}
              stroke={dark ? 'rgba(236,234,228,.22)' : colors.line2}
              strokeWidth={1.5}
            />
          );
        })}
      </svg>
      <div style={{position: 'absolute', left: c.x, top: c.y, opacity: prog(frame, startFrame, 18, ease), transform: `scale(${0.85 + 0.15 * prog(frame, startFrame, 18, ease)})`}}>
        <div style={{position: 'absolute', left: -AV_M / 2, top: -AV_M / 2}}>
          <Avatar initials={manager.name.slice(0, 1)} index={avatarIndex[manager.name] ?? 0} size={AV_M} />
        </div>
        {label(manager, AV_M)}
      </div>
      {agents.map((a, i) => {
        const p = prog(frame, startFrame + 8 + i * 6, 18, ease);
        return (
          <div key={a.name} style={{position: 'absolute', left: pos[i].x, top: pos[i].y, opacity: p, transform: `scale(${0.8 + 0.2 * p})`}}>
            <div style={{position: 'absolute', left: -AV / 2, top: -AV / 2}}>
              <Avatar initials={a.name.slice(0, 1)} index={avatarIndex[a.name] ?? i + 1} size={AV} />
            </div>
            {label(a, AV)}
          </div>
        );
      })}
    </div>
  );
};

