import React from 'react';
import {Series} from 'remotion';
import {S1SayIt} from '../scenes/S1SayIt';
import {S2Split} from '../scenes/S2Split';
import {S3Team} from '../scenes/S3Team';
import {S4Night} from '../scenes/S4Night';
import {S5Proof} from '../scenes/S5Proof';
import {S6Yours} from '../scenes/S6Yours';
import {S7End} from '../scenes/S7End';
import {heroScenes, sec, SceneId} from '../script';

const scenes: Record<SceneId, React.FC<{pace?: number}>> = {
  s1: S1SayIt,
  s2: S2Split,
  s3: S3Team,
  s4: S4Night,
  s5: S5Proof,
  s6: S6Yours,
  s7: S7End,
};

/** Hero, 1920x1080: s1–s7 in order. Durations come from script.ts. */
export const Hero: React.FC = () => (
  <Series>
    {heroScenes.map((s) => {
      const Scene = scenes[s.id];
      return (
        <Series.Sequence key={s.id} durationInFrames={sec(s.seconds)} name={`${s.id} ${s.name}`}>
          <Scene />
        </Series.Sequence>
      );
    })}
  </Series>
);
