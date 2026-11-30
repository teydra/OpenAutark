// B-055 Q4: while the feedback cell is held (talk), a slim pill right under it with a narrow live
// waveform – the dictation's input level, the newest on the right, like transcription apps; quiet dots until the
// microphone is open. The waveform is the text field island's one drawer (lib/field/Wave.tsx, WAVE_PILL – Einfach-Runde 2,
// point 29). Fixed in the viewport under the cell (portalled to <body>), so nothing in the page moves.
// Feedback 16.11.2026: under a cell drawn in an open dialog or the snapshot overlay (lib/dialog.tsx DialogSlot) the
// pill goes into that dialog's top layer (lib/top-layer.ts), so it shows above it.
// Owns: the pill and where it stands. Never: opens the microphone, computes levels or draws them itself.

import { createPortal } from 'preact/compat';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Wave, WAVE_PILL, waveWidth } from '../lib/field/Wave.tsx';
import { showInTopLayer } from '../lib/top-layer.ts';

export function TalkPill(props: { anchor: HTMLElement | null; live: boolean }) {
  const pill = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const { anchor, live } = props;

  useLayoutEffect(() => showInTopLayer(pill.current), []); // inside a dialog: above it

  useLayoutEffect(() => {
    if (!anchor) return;
    const box = anchor.getBoundingClientRect();
    const width = waveWidth(WAVE_PILL) + 24; // the pill's padding (feedback.css .feedback-talk)
    setPlace({ left: Math.max(8, Math.min(innerWidth - width - 8, box.left + box.width / 2 - width / 2)), top: box.bottom + 6 });
  }, [anchor]);

  return createPortal(
    <div ref={pill} class={`feedback-talk${live ? ' live' : ' starting'}`} role="status" aria-label={live ? 'Listening' : 'Starting dictation'}
      style={{ left: `${place?.left ?? -9999}px`, top: `${place?.top ?? -9999}px` }}>
      <Wave state={live ? 'live' : 'starting'} look={WAVE_PILL} />
    </div>,
    anchor?.closest<HTMLElement>('dialog[open]') ?? document.body,
  );
}
