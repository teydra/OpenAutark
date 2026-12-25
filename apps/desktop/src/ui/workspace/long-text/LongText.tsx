// A text file of any length in the pane (the owner, 25.12.2026: no more "too large to show here"): its first lines at once,
// the rest as the person scrolls, on the PC and the phone alike. Under it one line says how far into the file they are,
// with Start and End: a phone has no scroll bar to pull. A tab that holds megabytes of text would stall, so only the
// blocks around the view are on the page (scroll.ts). A stored file (MediaView.tsx) and a file at its path (LongFile.tsx)
// are read the same way.
// Owns: the scroller, its two spacers, that line and the keys Home and End. Never: decides what to read (window.ts) or edits.

import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { useContextMenu } from '../../lib/context-menu.tsx';
import { fileSize } from '../../lib/format.ts';
import { errorText } from '../../lib/rpc.ts';
import { Spinner } from '../../lib/ui.tsx';
import type { Block } from './blocks.ts';
import { FileBytes, type AskPiece } from './bytes.ts';
import { TextScroll, type Phase, type Spot } from './scroll.ts';

/** A read that takes longer than this says so; a shorter one would only flicker. */
const SAY_LOADING_MS = 300;

/** Another file, or the same one read anew, is another view: give it a `key`. */
export interface LongTextProps {
  name: string;
  /** The file's bytes from `offset` on and its size; `wanted` says no once the view is gone. */
  ask: (offset: number, wanted: () => boolean) => ReturnType<AskPiece>;
  /** What stands here instead when the bytes are no text. */
  notText: ComponentChildren;
  /** Where it opens; its start unless said. */
  from?: Spot;
  /** Holds where the person is, for a view that opens there next. */
  at?: { current: Spot };
  /** The file on disk is another one now: the line says so and offers this. */
  reload?: () => void;
  /** Words after the place in the file, and more buttons at the line's end. */
  note?: string;
  children?: ComponentChildren;
  /** The line's right-click menu. */
  menu?: ReturnType<typeof useContextMenu>;
}

export function LongText(props: LongTextProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const above = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const below = useRef<HTMLDivElement>(null);
  const run = useRef<TextScroll | null>(null);
  /** The blocks that stand on the page, which may be older than the ones just handed over. */
  const standing = useRef<readonly Block[]>([]);
  const [blocks, setBlocks] = useState<readonly Block[]>([]);
  const [phase, setPhase] = useState<Phase>({ is: 'loading' });
  const [reached, setReached] = useState('');
  const [slow, setSlow] = useState(false);

  const say = () => {
    const now = run.current?.reached();
    if (now) setReached(`${fileSize(now.at)} of ${fileSize(now.size)}`);
    if (props.at) props.at.current = run.current?.here() ?? props.at.current;
  };
  const measure = () => { if (body.current) run.current?.drawn(standing.current, [...body.current.children].map((block) => block.getBoundingClientRect().height)); };

  useLayoutEffect(() => {
    const mine: TextScroll = new TextScroll(new FileBytes((offset) => props.ask(offset, () => !mine.ended)), {
      view: () => ({ top: scroller.current?.scrollTop ?? 0, height: scroller.current?.clientHeight ?? 0 }),
      page: () => scroller.current?.scrollHeight ?? 0,
      draw: setBlocks,
      place: (layout, top) => {
        if (!scroller.current || !above.current || !below.current) return;
        above.current.style.height = `${layout.above}px`;
        below.current.style.height = `${layout.below}px`;
        if (top !== null) scroller.current.scrollTop = top; // only when it has to: writing it ends a phone's running scroll
        say();
      },
      phase: setPhase,
    });
    run.current = mine;
    mine.go(props.from ?? 'start');
    const watch = new ResizeObserver(measure); // another width or text size: the blocks have new heights
    if (scroller.current) watch.observe(scroller.current);
    if (body.current) watch.observe(body.current);
    return () => { watch.disconnect(); mine.stop(); };
  }, []);

  useLayoutEffect(() => {
    standing.current = blocks;
    if (below.current && run.current) below.current.style.height = `${run.current.room()}px`; // before anything is measured
    measure();
  }, [blocks]);

  useEffect(() => {
    setSlow(false);
    if (phase.is !== 'loading') return undefined;
    const timer = setTimeout(() => setSlow(true), SAY_LOADING_MS);
    return () => clearTimeout(timer);
  }, [phase]);

  const text = useMemo(() => blocks.map((block) => (
    <div key={`${block.start}-${block.end}`} class={`long-text-block${block.opens ? ' opens' : ''}${block.closes ? ' closes' : ''}`}>{block.text}</div>
  )), [blocks]);

  if (phase.is === 'no-text') return <>{props.notText}</>;
  const failed = phase.is === 'failed' ? errorText(phase.error) : '';
  const go = (to: 'start' | 'end') => run.current?.go(to);
  return (
    <div class="long-text">
      <div class="long-text-scroll" ref={scroller} tabIndex={0} role="document" aria-label={props.name}
        onScroll={() => { run.current?.moved(); say(); }}
        onKeyDown={(event) => {
          if ((event.key !== 'Home' && event.key !== 'End') || event.shiftKey || event.altKey) return;
          event.preventDefault();
          go(event.key === 'Home' ? 'start' : 'end');
        }}>
        <div ref={above} aria-hidden="true" />
        <div ref={body} class="pane-media-text">{text}</div>
        <div ref={below} aria-hidden="true" />
      </div>
      {!blocks.length && slow && <div class="long-text-first"><Spinner label="Loading file" /></div>}
      <div class={`pane-foot${failed ? ' is-error' : ''}`} {...props.menu}>
        <span class="pane-foot-text" title={failed}>{failed || (props.reload ? 'Changed on disk' : slow ? 'Loading' : [reached, props.note].filter(Boolean).join(' · '))}</span>
        <div class="long-text-buttons">
          {props.reload ? <button type="button" class="button secondary" onClick={props.reload}>Reload</button>
            : failed && <button type="button" class="button secondary" onClick={() => run.current?.again()}>Try again</button>}
          <button type="button" class="button secondary" onClick={() => go('start')}>Start</button>
          <button type="button" class="button secondary" onClick={() => go('end')}>End</button>
          {props.children}
        </div>
      </div>
    </div>
  );
}
