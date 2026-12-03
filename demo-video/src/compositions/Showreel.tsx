import React from 'react';
import {AbsoluteFill, Series, useVideoConfig} from 'remotion';
import {AppWindow} from '../components/AppWindow';
import {Backdrop} from '../components/Backdrop';
import {Caption} from '../components/Caption';
import {ChatCard} from '../components/ChatCard';
import {EndCard} from '../components/EndCard';
import {Eyebrow} from '../components/Eyebrow';
import {KineticLine} from '../components/KineticLine';
import {LogStream} from '../components/LogStream';
import {Mark} from '../components/Mark';
import {ModeToggle} from '../components/ModeToggle';
import {OrgConstellation} from '../components/OrgConstellation';
import {SignalDot} from '../components/SignalDot';
import {TaskRow} from '../components/TaskRow';
import {Wordmark} from '../components/Wordmark';
import {colors} from '../theme';
import {avatarIndex} from '../theme';
import {sec, showreelSlides, t} from '../script';

const Demo: React.FC<{id: string}> = ({id}) => {
  const {width, height} = useVideoConfig();
  const cx = width / 2;
  const cy = height / 2;
  switch (id) {
    case 'backdrop':
      return (
        <AbsoluteFill>
          <div style={{position: 'absolute', left: 0, top: 0, width: width / 2, height, overflow: 'hidden'}}>
            <Backdrop variant="paper" grain={0.08} />
          </div>
          <div style={{position: 'absolute', left: width / 2, top: 0, width: width / 2, height, overflow: 'hidden'}}>
            <div style={{position: 'absolute', left: -width / 2, top: 0, width, height}}>
              <Backdrop variant="night" dawn grain={0.08} />
            </div>
          </div>
        </AbsoluteFill>
      );
    case 'mark':
      return (
        <div style={{position: 'absolute', left: cx - 180, top: cy - 160}}>
          <Mark size={360} animate="draw" startFrame={4} />
        </div>
      );
    case 'wordmark':
      return (
        <div style={{position: 'absolute', left: cx - 450, top: cy - 90}}>
          <Wordmark height={160} animate startFrame={4} />
        </div>
      );
    case 'signaldot':
      return (
        <SignalDot
          size={34}
          trail
          pulse={[40, 62]}
          keyframes={[
            {frame: 6, x: cx - 600, y: cy},
            {frame: 40, x: cx, y: cy - 160},
            {frame: 62, x: cx + 600, y: cy + 80},
          ]}
        />
      );
    case 'kineticline':
      return (
        <div style={{position: 'absolute', left: cx - 800, top: cy - 130, width: 1600, display: 'flex', justifyContent: 'center'}}>
          <KineticLine text={t.showreel.demoHeadline} fontSize={190} align="center" startFrame={4} />
        </div>
      );
    case 'eyebrow':
      return (
        <div style={{position: 'absolute', left: cx - 250, top: cy - 14}}>
          <Eyebrow text={t.s2.eyebrow} dot size={30} startFrame={4} />
        </div>
      );
    case 'chatcard':
      return (
        <div style={{position: 'absolute', left: cx - 380, top: cy - 160}}>
          <ChatCard
            name={t.s2.manager.name}
            role={t.s2.manager.role}
            avatarIndex={avatarIndex[t.s2.manager.name]}
            message={t.s2.manager.message}
            startFrame={4}
            working
            workingLabel="Working…"
          />
        </div>
      );
    case 'taskrow':
      return (
        <div style={{position: 'absolute', left: cx - 400, top: cy - 170, display: 'flex', flexDirection: 'column', gap: 16}}>
          {t.s2.tasks.slice(0, 3).map((x, i) => (
            <TaskRow key={x.title} title={x.title} owner={x.owner} startFrame={4 + i * 6} workingAt={22 + i * 6} doneAt={50 + i * 10} labels={t.status} />
          ))}
        </div>
      );
    case 'logstream':
      return (
        <div style={{position: 'absolute', left: cx - 380, top: cy - 90}}>
          <LogStream lines={t.s3.log} startFrame={4} perLineFrames={16} />
        </div>
      );
    case 'appwindow':
      return (
        <div style={{position: 'absolute', left: cx - 530, top: cy - 330}}>
          <AppWindow
            width={1060}
            height={560}
            rotateX={[6, 2]}
            rotateY={[14, -4]}
            scale={[0.92, 1]}
            motionStart={0}
            motionFrames={40}
            focus={[{frame: 40, x: 0.3, y: 0.3, zoom: 1.8}]}
          />
        </div>
      );
    case 'caption':
      return <Caption captions={t.showreel.captions.map((c) => ({...c, to: sec(2)}))} />;
    case 'constellation':
      return <OrgConstellation manager={t.s3.manager} agents={t.s3.agents} left={cx - 450} top={cy - 400} width={900} height={800} startFrame={2} />;
    case 'modetoggle':
      return (
        <div style={{position: 'absolute', left: cx - 400, top: cy - 120}}>
          <ModeToggle title={t.s6.toggleTitle} options={t.s6.options} width={800} startFrame={2} switchAt={40} />
        </div>
      );
    case 'endcard':
      return <EndCard tagline={t.s7.tagline} line={t.s7.line} url={t.s7.url} startFrame={2} />;
    default:
      return null;
  }
};

/** Showreel: every component once, labelled. Doubles as the style guide and smoke test. */
export const Showreel: React.FC = () => (
  <Series>
    {showreelSlides.map((s, i) => (
      <Series.Sequence key={s.id} durationInFrames={sec(s.seconds)} name={s.label}>
        <Backdrop variant="paper">
          <Demo id={s.id} />
          <div style={{position: 'absolute', left: 96, top: 72}}>
            <Eyebrow text={`${String(i + 1).padStart(2, '0')} · ${s.label}`} dot animate={false} color={s.id === 'backdrop' ? colors.ink : undefined} />
          </div>
        </Backdrop>
      </Series.Sequence>
    ))}
  </Series>
);
