import React from 'react';
import {Backdrop} from '../components/Backdrop';
import {KineticLine} from '../components/KineticLine';
import {ModeToggle} from '../components/ModeToggle';
import {t} from '../script';
import {SceneProps, useScene} from './useScene';

/** s6 "yours": own PC, own plans, then the Trust AI / Secure choice. (Wide only.) */
export const S6Yours: React.FC<SceneProps> = ({pace = 1}) => {
  const {width, at} = useScene(pace);
  const tw = 800;
  return (
    <Backdrop variant="paper">
      <div style={{position: 'absolute', left: 0, width, top: 330, display: 'flex', justifyContent: 'center'}}>
        <KineticLine text={t.s6.headline} fontSize={112} align="center" maxWidth={1500} startFrame={at(0.3)} exit={at(4.3)} />
      </div>
      <div style={{position: 'absolute', left: (width - tw) / 2, top: 290}}>
        <ModeToggle title={t.s6.toggleTitle} options={t.s6.options} width={tw} startFrame={at(4.7)} switchAt={at(6.4)} />
      </div>
      <div style={{position: 'absolute', left: 0, width, top: 640, display: 'flex', justifyContent: 'center'}}>
        <KineticLine text={t.s6.caption} fontSize={56} align="center" startFrame={at(5.4)} />
      </div>
    </Backdrop>
  );
};
