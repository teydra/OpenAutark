// One slide alone and larger (24.12.2026). A slide lies on its side and a phone stands: at the phone's width its small print cannot be
// read. So it opens larger than the screen, at the place that was tapped, and is moved and zoomed with the fingers. Here its links and
// videos work. A second tap, the arrow, Escape or the phone's Back lead back to the list.
// Owns: this view, its bar and the way back. Never: the list below it, which keeps its place.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { addBackLayer } from '../../../lib/back-layers.ts';
import { toastError } from '../../../lib/toasts.ts';
import { IconButton } from '../../../lib/ui.tsx';
import { useZoom } from '../pdf/zoom.ts';
import type { ViewProps } from '../view-file.ts';
import { Live } from './live.ts';
import type { Deck } from './model.ts';
import { largeWidth } from './sizes.ts';
import { Below, SlidePaper, useSlide } from './SlidePaper.tsx';

/** Which slide, and where on it the finger was, in shares of its width and height. */
export interface Tapped { index: number; x: number; y: number }

export function SlideAlone({ deck, tapped, onOpen, onMove, onClose }: { deck: Deck; tapped: Tapped; onOpen: ViewProps['onOpen']; onMove(index: number): void; onClose(): void }) {
  const { index } = tapped;
  const view = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const whole = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const read = useSlide(deck, index, true);
  useZoom(view);

  useLayoutEffect(() => {
    const host = view.current!;
    const measure = () => setWidth(largeWidth(host.clientWidth, host.clientHeight, deck));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(host);
    return () => watch.disconnect();
  }, []);

  // A tap in the middle or on the left keeps the beginnings of the lines in view. A tap further right brings that part to the middle.
  useLayoutEffect(() => {
    const [host, sheet] = [view.current!, paper.current];
    if (!width || !sheet) return;
    host.scrollTo({ left: tapped.x <= 0.51 ? 0 : sheet.offsetLeft + sheet.offsetWidth * tapped.x - host.clientWidth / 2, top: sheet.offsetTop + sheet.offsetHeight * tapped.y - host.clientHeight / 2, behavior: 'instant' });
  }, [index, width > 0]);

  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement;
    whole.current?.focus({ preventScroll: true });
    const away = addBackLayer({ open: () => true, close: () => close.current() });
    return () => { away(); if (before instanceof HTMLElement) before.focus({ preventScroll: true }); };
  }, []);

  const go = (step: number) => { const next = index + step; if (next >= 0 && next < deck.count) onMove(next); };
  const keys = (event: KeyboardEvent) => {
    const step = event.key === 'ArrowRight' || event.key === 'PageDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'PageUp' ? -1 : 0;
    if (event.key !== 'Escape' && !step) return;
    event.preventDefault();
    event.stopPropagation(); // Escape would also close the whole panel
    if (step) go(step); else onClose();
  };
  const tap = (event: MouseEvent) => {
    if ((event.target as Element).closest('a, button') || !getSelection()?.isCollapsed) return;
    onClose();
  };
  const live = useMemo(() => ({
    play: (part: string) => {
      deck.media(part).then((media) => { if (!media) throw new Error('It is not in this file.'); onOpen(media); }).catch((error: unknown) => toastError(error, "Couldn't play this"));
    },
  }), [deck]);

  const slide = read && 'slide' in read ? read.slide : null;
  const number = slide?.number ?? index + 1;
  return (
    <div class="slides-alone" ref={whole} tabIndex={-1} role="group" aria-label={`Slide ${number}`} onKeyDown={keys}>
      <div class="slides-bar">
        <IconButton icon="arrow-left" label="Back to all slides" onClick={onClose} />
        <span class="slides-where" aria-live="polite">Slide {index + 1} of {deck.count}{slide?.hidden ? ' · Hidden' : ''}</span>
        <IconButton icon="caret-left" label="Previous slide" disabled={index === 0} onClick={() => go(-1)} />
        <IconButton icon="caret-right" label="Next slide" disabled={index === deck.count - 1} onClick={() => go(1)} />
      </div>
      <div class="slides-large" ref={view} onClick={tap}>
        {width > 0 && (
          <div class="slides-large-room">
            <Live.Provider value={live}>
              <SlidePaper key={index} deck={deck} read={read} near width={width} box={paper} />
              {slide && <Below slide={slide} />}
            </Live.Provider>
          </div>
        )}
      </div>
    </div>
  );
}
