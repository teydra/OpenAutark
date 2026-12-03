import React from 'react';
import {Composition, Still} from 'remotion';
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
  </>
);
