import React from 'react';
import {Backdrop} from '../components/Backdrop';
import {Wordmark} from '../components/Wordmark';
import {KineticLine} from '../components/KineticLine';
import {t} from '../script';

/** Thumbnail still, 1280x720: wordmark + headline. Everything static (no animation delays). */
export const Thumbnail: React.FC = () => (
  <Backdrop variant="paper">
    <div style={{position: 'absolute', left: 90, top: 84}}>
      <Wordmark height={78} animate={false} />
    </div>
    <div style={{position: 'absolute', left: 90, top: 300, width: 1100}}>
      <KineticLine text={t.thumbnail.headline} fontSize={78} animate={false} maxWidth={1100} />
    </div>
  </Backdrop>
);
