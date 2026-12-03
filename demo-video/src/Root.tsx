import React from 'react';
import {Composition, Folder, Still} from 'remotion';
import {Filmstrip, filmstripSize} from './logo/Filmstrip';
import {LOGO_FPS, logoAnimations} from './logo';
import {Hero} from './compositions/Hero';
import {Loop} from './compositions/Loop';
import {Showreel} from './compositions/Showreel';
import {Thumbnail} from './compositions/Thumbnail';
import {Vertical} from './compositions/Vertical';
import {loadFonts} from './lib/fonts';
import {FPS, heroScenes, loopSeconds, sec, showreelSlides, thumbnailSize, totalFrames, verticalScenes} from './script';

// Remotion waits for the fonts before it renders a frame.
loadFonts();

export const RemotionRoot: React.FC = () => (
  <>
    <Composition id="Hero" component={Hero} width={1920} height={1080} fps={FPS} durationInFrames={totalFrames(heroScenes)} />
    <Composition id="Vertical" component={Vertical} width={1080} height={1920} fps={FPS} durationInFrames={totalFrames(verticalScenes)} />
    <Composition id="Loop" component={Loop} width={1920} height={1080} fps={FPS} durationInFrames={sec(loopSeconds)} />
    <Composition id="Showreel" component={Showreel} width={1920} height={1080} fps={FPS} durationInFrames={totalFrames(showreelSlides)} />
    <Still id="Thumbnail" component={Thumbnail} width={thumbnailSize.width} height={thumbnailSize.height} />
    {/* The five logo animations: square, 60 fps, on paper and on night. */}
    {(['light', 'dark'] as const).map((theme) => (
      <Folder key={theme} name={theme === 'light' ? 'Logo' : 'Logo-dark'}>
        {logoAnimations.map((a) => (
          <Composition
            key={a.id}
            id={`Logo-${a.id}${theme === 'dark' ? '-dark' : ''}`}
            component={a.component}
            width={1080}
            height={1080}
            fps={LOGO_FPS}
            durationInFrames={Math.round(a.seconds * LOGO_FPS)}
            defaultProps={{theme, background: true}}
          />
        ))}
        <Composition
          id={`Logo-Filmstrip${theme === 'dark' ? '-dark' : ''}`}
          component={Filmstrip}
          width={filmstripSize.width}
          height={filmstripSize.height}
          fps={LOGO_FPS}
          // As long as the longest animation: a frozen frame is never later than its composition's last frame.
          durationInFrames={Math.round(Math.max(...logoAnimations.map((a) => a.seconds)) * LOGO_FPS)}
          defaultProps={{theme}}
        />
      </Folder>
    ))}
  </>
);
