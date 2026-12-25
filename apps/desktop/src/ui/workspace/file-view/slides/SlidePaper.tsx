// One slide's sheet, scaled to the width it gets (24.12.2026): the drawing, or plain lines for a slide that says no places, and what
// shows until it is read. Used twice: in the list, and by the slide shown alone.
// Owns: reading a slide when it is wanted, and its sheet. Never: decides which slide shows, or how wide.

import type { ComponentChildren, RefObject } from 'preact';
import { useLayoutEffect, useState } from 'preact/hooks';
import { Spinner } from '../../../lib/ui.tsx';
import { whyNot } from '../Parsed.tsx';
import type { Deck, Slide } from './model.ts';
import { SlideDrawing } from './SlideDrawing.tsx';

export type Read = { index: number; slide: Slide } | { index: number; why: string } | null;

/** Slide `index` once `wanted`; it stays after that, only its drawing goes when it is far away. */
export function useSlide(deck: Deck, index: number, wanted: boolean): Read {
  const [read, setRead] = useState<Read>(null);
  useLayoutEffect(() => {
    if (!wanted || read?.index === index) return undefined;
    let alive = true;
    deck.slide(index).then((slide) => { if (alive) setRead({ index, slide }); }, (error: unknown) => {
      console.error('[file-view] slide', index + 1, error);
      if (alive) setRead({ index, why: whyNot(error) });
    });
    return () => { alive = false; };
  }, [deck, index, wanted]);
  return read?.index === index ? read : null;
}

interface PaperProps {
  deck: Deck;
  read: Read;
  /** Near enough to be drawn. */
  near: boolean;
  /** Its width on the screen, at zoom 1. */
  width: number;
  box?: RefObject<HTMLDivElement>;
  children?: ComponentChildren;
}

/** A slide without places has its words alone; one with places may still hold a line or two that have none. */
const onlyWords = (slide: Slide): boolean => !slide.shapes.length && slide.words.some((line) => line.trim());

export function SlidePaper({ deck, read, near, width, box, children }: PaperProps) {
  const slide = read && 'slide' in read ? read.slide : null;
  const plain = slide && onlyWords(slide);
  const style = { '--slide-width': `${width}px`, '--slide-scale': String(width / deck.width), [plain ? 'minHeight' : 'height']: `calc(${(width * deck.height) / deck.width}px * var(--zoom, 1))` };
  return (
    <div class={plain ? 'slides-paper plain' : 'slides-paper'} style={style} ref={box} aria-busy={near && !read}>
      {near && !read && <span class="slides-waits"><Spinner label="Loading slide" /></span>}
      {near && slide && (plain ? <div class="slides-plain"><Words lines={slide.words} /></div> : <SlideDrawing deck={deck} slide={slide} />)}
      {read && 'why' in read && <p class="slides-failed">Autark can't show this slide.{read.why ? ` ${read.why}` : ''}</p>}
      {children}
    </div>
  );
}

export const Words = ({ lines }: { lines: string[] }) => <>{lines.map((line, at) => <p key={at}>{line || '\u00a0'}</p>)}</>;

/** Words of a drawn slide that have no place on it, and what else its sheet does not say. */
export function Below({ slide }: { slide: Slide }) {
  const loose = onlyWords(slide) ? [] : slide.words.filter((line) => line.trim());
  if (!loose.length && !slide.left) return null;
  return (
    <div class="slides-below">
      <Words lines={loose} />
      {slide.left && <p class="pane-note">This slide holds more than is shown here.</p>}
    </div>
  );
}
