import {loadFont} from '@remotion/fonts';
import {staticFile} from 'remotion';

/** Loads the self-hosted OFL fonts (public/fonts). Remotion waits for them before rendering. */
export const loadFonts = (): Promise<unknown> =>
  Promise.all([
    loadFont({
      family: 'Geist',
      url: staticFile('fonts/geist-normal-300_700-latin.woff2'),
      weight: '300 700',
      style: 'normal',
    }),
    loadFont({
      family: 'Geist Mono',
      url: staticFile('fonts/geist-mono-normal-400-latin.woff2'),
      weight: '400',
      style: 'normal',
    }),
    loadFont({
      family: 'Geist Mono',
      url: staticFile('fonts/geist-mono-normal-500-latin.woff2'),
      weight: '500',
      style: 'normal',
    }),
    loadFont({
      family: 'Instrument Serif',
      url: staticFile('fonts/instrument-serif-italic-400-latin.woff2'),
      weight: '400',
      style: 'italic',
    }),
  ]);
