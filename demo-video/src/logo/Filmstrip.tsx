import React from 'react';
import {AbsoluteFill, Freeze, useVideoConfig} from 'remotion';
import {colors, fonts} from '../theme';
import {logoAnimations} from './index';
import {StageSizeProvider, type LogoTheme} from './Stage';

/**
 * A contact sheet: every logo animation as a row of stills, evenly spaced from its first to its last frame.
 * For checking the motion at a glance, without playing anything.
 */
export const FILMSTRIP_COLUMNS = 10;
const CELL = 300;
const GAP = 10;
const LABEL = 170;
export const filmstripSize = {
  width: LABEL + FILMSTRIP_COLUMNS * (CELL + GAP) + GAP,
  height: logoAnimations.length * (CELL + 34) + GAP * 2,
};

export const Filmstrip: React.FC<{theme?: LogoTheme}> = ({theme = 'light'}) => {
  const {fps} = useVideoConfig();
  const dark = theme === 'dark';
  return (
    <AbsoluteFill style={{background: dark ? colors.night3 : colors.paper3, padding: GAP}}>
      {logoAnimations.map((a, row) => {
        const last = Math.round(a.seconds * fps) - 1;
        return (
          <div key={a.id} style={{position: 'absolute', left: GAP, top: GAP + row * (CELL + 34), display: 'flex', gap: GAP}}>
            <div style={{width: LABEL - GAP, fontFamily: fonts.mono, fontSize: 18, color: dark ? colors.moon : colors.ink, paddingTop: 8}}>
              {row + 1} · {a.id}
              <div style={{fontSize: 14, opacity: 0.6, marginTop: 6}}>{a.seconds} s</div>
            </div>
            {Array.from({length: FILMSTRIP_COLUMNS}, (_, i) => {
              const frame = Math.round((last * i) / (FILMSTRIP_COLUMNS - 1));
              const Animation = a.component;
              return (
                <div key={i} style={{width: CELL}}>
                  <div style={{position: 'relative', width: CELL, height: CELL, overflow: 'hidden'}}>
                    <StageSizeProvider value={{width: CELL, height: CELL}}>
                      <Freeze frame={frame}>
                        <Animation theme={theme} />
                      </Freeze>
                    </StageSizeProvider>
                  </div>
                  <div style={{fontFamily: fonts.mono, fontSize: 13, color: dark ? colors.moon2 : colors.ink3, marginTop: 4}}>
                    {(frame / fps).toFixed(2)} s
                  </div>
                </div>
              );
            })}
          </div>
        );
      })}
    </AbsoluteFill>
  );
};
