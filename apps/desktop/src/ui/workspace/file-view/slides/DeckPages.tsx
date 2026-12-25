// A deck in the Media tab (24.12.2026, the owner: everything a chat holds can be looked at on the phone): its slides one under the
// other, as wide as the screen, each with its number and, closed at first, what the speaker noted. Only slides near the screen are
// drawn. A tap shows one alone and larger. Whoever has a Deck, from whatever file, shows it with this.
// Owns: the list, and which slide is open alone. Never: reads a file (parse.ts), or draws a slide (SlideDrawing.tsx).

import { useId, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Icon } from '../../../lib/ui.tsx';
import type { ViewProps } from '../view-file.ts';
import type { Deck } from './model.ts';
import { SlideAlone, type Tapped } from './SlideAlone.tsx';
import { Below, SlidePaper, Words, useSlide } from './SlidePaper.tsx';
import { listWidth } from './sizes.ts';

type Watch = (el: Element, near: (is: boolean) => void) => () => void;

export function DeckPages({ deck, onOpen }: { deck: Deck; onOpen: ViewProps['onOpen'] }) {
  const list = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [alone, setAlone] = useState<Tapped | null>(null);

  useLayoutEffect(() => {
    const host = list.current!;
    const measure = () => setWidth(listWidth(host.clientWidth));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(host);
    return () => watch.disconnect();
  }, []);

  /** One watcher for all slides, however many there are. */
  const watch = useMemo<Watch>(() => {
    const told = new Map<Element, (is: boolean) => void>();
    let eye: IntersectionObserver | null = null;
    return (el, near) => {
      eye ??= new IntersectionObserver((seen) => { for (const one of seen) told.get(one.target)?.(one.isIntersecting); }, { root: list.current, rootMargin: '100% 0px' });
      told.set(el, near);
      eye.observe(el);
      return () => { told.delete(el); eye?.unobserve(el); };
    };
  }, []);

  const cards = useMemo(() => Array.from({ length: width ? deck.count : 0 }, (_, index) => <Card key={index} deck={deck} index={index} width={width} watch={watch} onTap={setAlone} />), [deck, width]);

  return (
    <div class="slides">
      <div class="slides-list" ref={list} role="document" aria-label={`${deck.count} ${deck.count === 1 ? 'slide' : 'slides'}`} inert={alone !== null}>
        <div class="slides-cards">
          {cards}
          {deck.more > 0 && <p class="pane-note">{deck.more} more {deck.more === 1 ? 'slide is' : 'slides are'} not shown.</p>}
        </div>
      </div>
      {alone && <SlideAlone deck={deck} tapped={alone} onOpen={onOpen} onMove={(index) => setAlone({ index, x: 0, y: 0 })} onClose={() => setAlone(null)} />}
    </div>
  );
}

function Card({ deck, index, width, watch, onTap }: { deck: Deck; index: number; width: number; watch: Watch; onTap(at: Tapped): void }) {
  const card = useRef<HTMLElement>(null);
  const [near, setNear] = useState(index < 3); // Start the first screen before the observer answers.
  const [noted, setNoted] = useState(false);
  const notes = useId();
  const read = useSlide(deck, index, near);
  useLayoutEffect(() => watch(card.current!, setNear), []);

  const slide = read && 'slide' in read ? read.slide : null;
  const number = slide?.number ?? index + 1;
  const open = (event: MouseEvent) => {
    if (!getSelection()?.isCollapsed) return; // words were marked, not tapped
    const box = (event.currentTarget as Element).getBoundingClientRect();
    const known = event.detail > 0 && box.width && box.height; // 0: the keyboard
    onTap({ index, x: known ? (event.clientX - box.left) / box.width : 0, y: known ? (event.clientY - box.top) / box.height : 0 });
  };
  return (
    <section class="slides-card" ref={card} style={{ width: `${width}px` }}>
      <div
        class="slides-tap" role="button" tabIndex={0} aria-label={`Slide ${number}, show larger`} onClick={open}
        onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onTap({ index, x: 0, y: 0 }); } }}
      >
        <SlidePaper deck={deck} read={read} near={near} width={width} />
      </div>
      <div class="slides-foot">
        <span class="slides-number">{number}</span>
        {slide?.hidden && <span class="slides-hidden"><Icon name="eye-slash" size={14} />Hidden</span>}
        {slide && slide.notes.length > 0 && (
          <button type="button" class="slides-notes-button" aria-expanded={noted} aria-controls={notes} onClick={() => setNoted(!noted)}>
            Notes<Icon name={noted ? 'caret-up' : 'caret-down'} size={14} />
          </button>
        )}
      </div>
      {slide && noted && <div class="slides-notes" id={notes}><Words lines={slide.notes} /></div>}
      {slide && <Below slide={slide} />}
    </section>
  );
}
