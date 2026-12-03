import React from 'react';
import {Backdrop} from '../components/Backdrop';
import {ChatCard} from '../components/ChatCard';
import {Eyebrow} from '../components/Eyebrow';
import {SignalDot, DotKey} from '../components/SignalDot';
import {TaskRow, taskRowMetrics} from '../components/TaskRow';
import {avatarIndex} from '../theme';
import {t} from '../script';
import {SceneProps, useScene} from './useScene';
import {Zoom} from './Zoom';

/** s2 "split": the dot flies to the manager, who splits the job into tasks. */
export const S2Split: React.FC<SceneProps> = ({pace = 1}) => {
  const {width, tall, safe, at, k} = useScene(pace, 1.25);
  const m = taskRowMetrics(false);
  const gap = tall ? 12 : 16;

  // Layout
  const chat = tall ? {left: safe.left, top: safe.top + 70, width: safe.width} : {left: 160, top: 340, width: 740};
  const rows = tall
    ? {left: safe.left, top: safe.top + 330, width: safe.width}
    : {left: 980, top: 340, width: 780};
  const eyebrowTop = tall ? safe.top : chat.top - 70;

  const avatar = {x: chat.left + 26 + 28, y: chat.top + 26 + 28};
  const rowStart = (i: number) => at(2.4) + i * at(0.55);
  const rowCheck = (i: number) => ({x: rows.left + m.checkboxX, y: rows.top + i * (m.height + gap) + m.checkboxY});

  const keys: DotKey[] = [
    {frame: 0, x: width + 60, y: 300},
    {frame: at(1), x: avatar.x, y: avatar.y},
    {frame: at(1.9), x: avatar.x, y: avatar.y},
    ...t.s2.tasks.map((_, i) => ({frame: rowStart(i), ...rowCheck(i)})),
    {frame: rowStart(3) + at(1.2), x: avatar.x, y: avatar.y},
  ];

  return (
    <Backdrop variant="paper">
      <Zoom k={k}>
      <div style={{position: 'absolute', left: chat.left, top: eyebrowTop}}>
        <Eyebrow text={t.s2.eyebrow} dot startFrame={at(0.6)} size={tall ? 24 : 20} />
      </div>
      <div style={{position: 'absolute', left: chat.left, top: chat.top}}>
        <ChatCard
          name={t.s2.manager.name}
          role={t.s2.manager.role}
          avatarIndex={avatarIndex[t.s2.manager.name]}
          message={t.s2.manager.message}
          startFrame={at(1)}
          width={chat.width}
          fontSize={tall ? 34 : 30}
        />
      </div>
      <div style={{position: 'absolute', left: rows.left, top: rows.top, display: 'flex', flexDirection: 'column', gap}}>
        {t.s2.tasks.map((task, i) => (
          <TaskRow key={task.title} title={task.title} owner={task.owner} width={rows.width} startFrame={rowStart(i)} workingAt={rowStart(i) + 22} labels={t.status} />
        ))}
      </div>
      <SignalDot size={26} trail pulse={[at(1), ...t.s2.tasks.map((_, i) => rowStart(i))]} keyframes={keys} hideFrom={rowStart(3) + at(1.2) + 6} />
      </Zoom>
    </Backdrop>
  );
};
