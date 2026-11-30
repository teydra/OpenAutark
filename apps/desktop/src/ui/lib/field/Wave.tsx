// The text field island (lib/field/, Einfach-Runde 2 point 29): the one drawer of the dictation's input level – a small
// scrolling waveform, the newest bar on the right – for the composer's spacer and the feedback cell's talk pill (its looks:
// wave-bars.ts); before, each drew its own. 'starting': a row of quiet dots (the CSS may pulse it) until the microphone is
// open; 'live': bars from lib/dictation.ts dictationLevels, repainted in requestAnimationFrame only while live and only when
// a new level arrived; 'idle': nothing. A canvas of fixed size, so nothing around it moves.
// Owns: when the wave paints and a key's wave state. Never: opens the microphone or computes levels (lib/dictation.ts does).

import { useEffect, useRef } from 'preact/hooks';
import { dictationLevels } from '../dictation.ts';
import { dictating, dictationStarting } from '../../chat/composer/voice.ts';
import { paintWave, waveWidth, type WaveLook } from './wave-bars.ts';

export { WAVE_FIELD, WAVE_PILL, waveWidth } from './wave-bars.ts';

export type WaveState = 'idle' | 'starting' | 'live';

/** A key's wave: live while it dictates, starting while its microphone opens. */
export function waveState(key: string): WaveState {
  if (dictating.value === key) return 'live';
  return dictationStarting.value === key ? 'starting' : 'idle';
}

export function Wave(props: { state: WaveState; look: WaveLook; class?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { state, look } = props;
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || state === 'idle') return;
    if (state === 'starting') { paintWave(canvas, null, look); return; }
    let seen = -1;
    let frame = 0;
    const draw = () => {
      frame = requestAnimationFrame(draw);
      if (dictationLevels.version === seen) return;
      seen = dictationLevels.version;
      paintWave(canvas, dictationLevels.list(), look);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [state, look]);
  if (state === 'idle') return null;
  return <canvas ref={ref} class={`${props.class ? `${props.class} ` : ''}${state}`} width={waveWidth(look)} height={look.height} aria-hidden="true" />;
}
