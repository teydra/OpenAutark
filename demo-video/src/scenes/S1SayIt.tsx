import React from 'react';
import {Backdrop} from '../components/Backdrop';
import {Composer, composerSend, COMPOSER_HEIGHT} from '../components/Composer';
import {KineticLine} from '../components/KineticLine';
import {SignalDot} from '../components/SignalDot';
import {t} from '../script';
import {SceneProps, useScene} from './useScene';

/** s1 "say-it": the user types, hits send, the dot leaves the send button. */
export const S1SayIt: React.FC<SceneProps> = ({pace = 1}) => {
  const {width, height, tall, safe, at} = useScene(pace);
  const cw = tall ? safe.width : 1040;
  const left = (width - cw) / 2;
  const top = tall ? safe.cy - COMPOSER_HEIGHT / 2 + 120 : height / 2 - COMPOSER_HEIGHT / 2 + 90;
  const sendAt = at(2.3);
  const send = composerSend(left, top, cw);
  return (
    <Backdrop variant="paper">
      <div style={{position: 'absolute', left: 0, width, top: tall ? safe.top + 40 : 200, display: 'flex', justifyContent: 'center'}}>
        <KineticLine text={t.s1.headline} fontSize={tall ? 150 : 150} align="center" startFrame={at(0.2)} />
      </div>
      <Composer
        left={left}
        top={top}
        width={cw}
        text={t.s1.typed}
        placeholder={t.s1.composerPlaceholder}
        startFrame={at(0.4)}
        typeFrom={at(0.9)}
        sendAt={sendAt}
      />
      <SignalDot
        size={26}
        trail
        pulse={[sendAt]}
        keyframes={[
          {frame: sendAt, x: send.x, y: send.y},
          {frame: sendAt + 10, x: send.x + 90, y: send.y - 150},
          {frame: sendAt + 26, x: width + 60, y: send.y - 340},
        ]}
      />
    </Backdrop>
  );
};
