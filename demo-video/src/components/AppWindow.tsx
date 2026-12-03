import React from 'react';
import {Video} from '@remotion/media';
import {Img, useCurrentFrame} from 'remotion';
import {lerp, prog} from '../lib/anim';
import {appGrey, colors, ease, easeIO, fonts, radii, shadows} from '../theme';

export type Focus = {
  /** The move to this target starts at this frame (and takes focusDuration). */
  frame: number;
  /** Target centre, 0..1 of the recording. */
  x: number;
  y: number;
  zoom: number;
};

export type AppWindowProps = {
  /** Recording: .mp4/.webm via <Video> from @remotion/media (renders on a server and in the browser), anything else via Img. Omit for a grey placeholder. */
  src?: string;
  title?: string;
  /** Recording (screen) size in px. */
  width?: number;
  height?: number;
  titleBar?: boolean;
  /** 3D tilt, animated from → to between motionStart and motionStart + motionFrames. */
  rotateX?: [number, number];
  rotateY?: [number, number];
  scale?: [number, number];
  motionStart?: number;
  motionFrames?: number;
  /** Punch-in zooms (easeIO). */
  focus?: Focus[];
  focusDuration?: number;
  startFrame?: number;
  placeholderLabel?: string;
};

const TITLE_H = 40;

const Placeholder: React.FC<{w: number; h: number; label: string}> = ({w, h, label}) => (
  <div style={{width: w, height: h, position: 'relative', background: appGrey.chrome, fontFamily: fonts.mono}}>
    <div style={{position: 'absolute', left: 0, top: 0, bottom: 0, width: w * 0.2, background: appGrey.sidebar, borderRight: `1px solid ${appGrey.line}`}}>
      {Array.from({length: 7}, (_, i) => (
        <div key={i} style={{margin: `${i === 0 ? 28 : 14}px 20px 0`, height: 16, borderRadius: 6, background: i === 2 ? '#e4e5e7' : '#ececed'}} />
      ))}
    </div>
    <div style={{position: 'absolute', left: w * 0.2, right: 0, top: 0, bottom: 0, background: appGrey.surface}}>
      {Array.from({length: 5}, (_, i) => (
        <div key={i} style={{margin: `${i === 0 ? 40 : 22}px 40px 0`, height: 54, borderRadius: 10, border: `1px solid ${appGrey.line}`, background: '#fafafa'}} />
      ))}
    </div>
    <div style={{position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center'}}>
      <div style={{padding: '12px 22px', borderRadius: 999, background: 'rgba(26,28,31,.82)', color: '#fff', fontSize: Math.max(14, w * 0.014), letterSpacing: '0.14em'}}>
        {label}
      </div>
    </div>
  </div>
);

export const AppWindow: React.FC<AppWindowProps> = ({
  src,
  title = 'Autark',
  width = 1280,
  height = 720,
  titleBar = true,
  rotateX = [0, 0],
  rotateY = [0, 0],
  scale = [1, 1],
  motionStart = 0,
  motionFrames = 60,
  focus = [],
  focusDuration = 24,
  startFrame = 0,
  placeholderLabel = 'RECORDING',
}) => {
  const frame = useCurrentFrame();
  const enter = prog(frame, startFrame, 24, ease);
  const m = prog(frame, motionStart, motionFrames, easeIO);

  // Focus: walk through the keyframes; each move starts at its frame.
  let cur = {x: 0.5, y: 0.5, zoom: 1};
  for (const k of [...focus].sort((a, b) => a.frame - b.frame)) {
    const t = prog(frame, k.frame, focusDuration, easeIO);
    if (frame < k.frame + focusDuration) {
      cur = {x: lerp(cur.x, k.x, t), y: lerp(cur.y, k.y, t), zoom: lerp(cur.zoom, k.zoom, t)};
      break;
    }
    cur = {x: k.x, y: k.y, zoom: k.zoom};
  }
  const z = cur.zoom;
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  const tx = clamp(width / 2 - cur.x * width * z, Math.min(0, width * (1 - z)), 0);
  const ty = clamp(height / 2 - cur.y * height * z, Math.min(0, height * (1 - z)), 0);

  const isVideo = !!src && /\.(mp4|webm)$/i.test(src);
  const content = !src ? (
    <Placeholder w={width} h={height} label={placeholderLabel} />
  ) : isVideo ? (
    <Video src={src} style={{width, height, objectFit: 'cover'}} muted />
  ) : (
    <Img src={src} style={{width, height, objectFit: 'cover'}} />
  );

  return (
    <div style={{perspective: 2600, opacity: enter, transform: `translateY(${(1 - enter) * 30}px)`}}>
      <div
        style={{
          width,
          transformStyle: 'preserve-3d',
          transform: `rotateX(${lerp(rotateX[0], rotateX[1], m)}deg) rotateY(${lerp(rotateY[0], rotateY[1], m)}deg) scale(${lerp(scale[0], scale[1], m)})`,
          borderRadius: radii.app,
          overflow: 'hidden',
          boxShadow: shadows.soft,
          border: `1px solid ${colors.line2}`,
          background: appGrey.chrome,
        }}
      >
        {titleBar ? (
          <div style={{height: TITLE_H, display: 'flex', alignItems: 'center', padding: '0 16px', gap: 8, background: appGrey.chrome, borderBottom: `1px solid ${appGrey.line}`, position: 'relative'}}>
            {[0, 1, 2].map((i) => (
              <span key={i} style={{width: 11, height: 11, borderRadius: '50%', background: '#d3d5d8'}} />
            ))}
            <span style={{position: 'absolute', left: 0, right: 0, textAlign: 'center', fontFamily: fonts.mono, fontSize: 13, letterSpacing: '0.14em', textTransform: 'uppercase', color: appGrey.muted}}>
              {title}
            </span>
          </div>
        ) : null}
        <div style={{width, height, overflow: 'hidden', position: 'relative'}}>
          <div style={{width, height, transformOrigin: '0 0', transform: `translate(${tx}px, ${ty}px) scale(${z})`}}>{content}</div>
        </div>
      </div>
    </div>
  );
};

