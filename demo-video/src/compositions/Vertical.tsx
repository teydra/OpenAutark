import React from 'react';
import {Series} from 'remotion';
import {S1SayIt} from '../scenes/S1SayIt';
import {S2Split} from '../scenes/S2Split';
import {S3Team} from '../scenes/S3Team';
import {S7End} from '../scenes/S7End';
import {sec, verticalScenes} from '../script';

const scenes: Record<string, React.FC<{pace?: number}>> = {s1: S1SayIt, s2: S2Split, s3: S3Team, s7: S7End};

/** Vertical, 1080x1920: s1, s2, s3 (shortened) and s7, laid out for the 9:16 safe zone. */
export const Vertical: React.FC = () => (
  <Series>
    {verticalScenes.map((s) => {
      const Scene = scenes[s.id];
      return (
        <Series.Sequence key={s.id} durationInFrames={sec(s.seconds)} name={`${s.id} ${s.name}`}>
          <Scene pace={s.pace} />
        </Series.Sequence>
      );
    })}
  </Series>
);
