import React from 'react';
import {AppWindow} from '../components/AppWindow';
import {Backdrop} from '../components/Backdrop';
import {KineticLine} from '../components/KineticLine';
import {SignalDot, DotKey} from '../components/SignalDot';
import {TaskRow, taskRowMetrics} from '../components/TaskRow';
import {t} from '../script';
import {SceneProps, useScene} from './useScene';

/** s5 "proof": a (placeholder) recording in a tilted window, tasks tick to done. (Wide only.) */
export const S5Proof: React.FC<SceneProps> = ({pace = 1}) => {
  const {at} = useScene(pace);
  const m = taskRowMetrics(true);
  const rows = {left: 1290, top: 300, width: 500, gap: 14};
  const doneAt = (i: number) => at(3.6) + i * at(1.1);
  const check = (i: number) => ({x: rows.left + m.checkboxX, y: rows.top + i * (m.height + rows.gap) + m.checkboxY});
  const keys: DotKey[] = t.s5.tasks.map((_, i) => ({frame: doneAt(i), ...check(i)}));
  return (
    <Backdrop variant="paper">
      <div style={{position: 'absolute', left: 160, top: 100}}>
        <KineticLine text={t.s5.headline} fontSize={104} startFrame={at(0.3)} />
      </div>
      <div style={{position: 'absolute', left: 120, top: 320}}>
        <AppWindow
          title={t.s5.windowTitle}
          width={1060}
          height={560}
          startFrame={at(0.4)}
          rotateX={[8, 2]}
          rotateY={[16, -5]}
          scale={[0.9, 1]}
          motionStart={at(0.4)}
          motionFrames={at(2.4)}
          focus={[
            {frame: at(3), x: 0.3, y: 0.3, zoom: 1.9},
            {frame: at(5.2), x: 0.72, y: 0.62, zoom: 1.8},
            {frame: at(7.4), x: 0.5, y: 0.5, zoom: 1},
          ]}
        />
      </div>
      <div style={{position: 'absolute', left: rows.left, top: rows.top, display: 'flex', flexDirection: 'column', gap: rows.gap}}>
        {t.s5.tasks.map((task, i) => (
          <TaskRow
            key={task.title}
            stacked
            title={task.title}
            owner={task.owner}
            width={rows.width}
            startFrame={at(0.8) + i * 6}
            workingAt={at(0.8) + i * 6 + 8}
            doneAt={doneAt(i)}
            labels={t.status}
          />
        ))}
      </div>
      <SignalDot size={24} pop trail keyframes={[{frame: doneAt(0) - 14, x: 1250, y: 200}, ...keys]} pulse={keys.map((k) => k.frame)} hideFrom={doneAt(3) + 24} />
    </Backdrop>
  );
};
