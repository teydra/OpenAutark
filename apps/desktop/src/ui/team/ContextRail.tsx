// The rail beside an agent's context (ContextView.tsx; CEO 18.12.2026: a bar at the side to scroll along and jump with): a named
// stop per area in the text's order, one for the skills and one for the models (CEO 25.12.2026), each with how many, and a
// small tick per stretch of the chat that differs by length and shape – a person's line, other text to the agent, the
// agent's own words, a tool call, its result (CEO 25.12.2026: "die Balken sind immer gleich"). In a long chat neighbours
// share a tick, which takes the most telling of them and jumps to that one. A press jumps, dragging runs along, the arrow
// keys go one by one; the frame shows what is on screen now. It only finds parts of the one text, by the marks on its blocks.
// At a phone's width the names stand in a row over the text and the ticks in a thin strip at its side (activity.css).
// It stays in view inside whatever scrolls around it (the side panel, the phone's sheet, the Activity page).
// Owns: the rail, where it stands and the jump. Never: draws or changes a block (a fold it jumps into, it opens).

import type { RefObject } from 'preact';
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ContextArea, ContextBlock, LiveSection } from '../../shared/text/context-text.ts';
import { railIndex, railKind, railTicks, type RailKind } from './context-pieces.ts';

const STOPS: Record<ContextArea | LiveSection['name'], string> = { system: 'System prompt', tools: 'Tools', chat: 'Chat', skills: 'Skills', models: 'Models' };
const KINDS: Record<RailKind, [string, string]> = {
  person: ['Person', 'A person'], input: ['Other input', 'To the agent'], own: ['Agent', 'The agent'], call: ['Call', 'Tool call'], result: ['Result', 'Tool result'],
};
const ROOM = 12; // px above a block after a jump, and the rail's own distance to the edges
const PAD = 12; // px the tick strip keeps free above and below its ticks
const TICK = 12; // px between two ticks while there is room …
const TIGHT = 8; // … and at the least
const SETTLE = 4; // frames a jump holds its block in place
const WAIT = 30; // frames a jump waits for a fold to draw its text

function scrollerOf(node: HTMLElement): HTMLElement {
  for (let up = node.parentElement; up; up = up.parentElement) if (/auto|scroll/.test(getComputedStyle(up).overflowY)) return up;
  return document.documentElement;
}

/** `stop`: the last marked block that begins above the top edge. */
interface Here { area?: ContextArea; stop: number }

export interface RailProps {
  root: RefObject<HTMLElement>;
  areas: ContextArea[];
  sections: LiveSection[];
  tools: number;
  /** The marked blocks in the text's order: the n-th carries data-stop="n". */
  stops: ContextBlock[];
}

export function ContextRail({ root, areas, sections, tools, stops }: RailProps) {
  const scroller = useRef<HTMLElement>();
  const named = useRef<HTMLDivElement>(null), track = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  const [room, setRoom] = useState(0);
  const [here, setHere] = useState<Here>({ stop: -1 });
  /** What the named stops hide of the text: at a phone's width they stand in a row over it. */
  const covered = (): number => (getComputedStyle(named.current!).position === 'sticky' ? named.current!.offsetHeight : 0);

  useLayoutEffect(() => {
    const view = root.current!;
    const box = scroller.current = scrollerOf(view);
    const areaNodes = [...view.querySelectorAll<HTMLElement>('[data-area]')];
    const stopNodes = [...view.querySelectorAll<HTMLElement>('[data-stop]')];
    const look = () => {
      const edge = box.getBoundingClientRect().top + covered() + ROOM * 3;
      const end = box.scrollTop > 0 && box.scrollTop + box.clientHeight >= box.scrollHeight - 2;
      // The last one that starts above the edge; they stand in order.
      const last = (nodes: HTMLElement[]) => {
        let low = 0, high = nodes.length;
        while (low < high) { const mid = (low + high) >> 1; if (nodes[mid]!.getBoundingClientRect().top <= edge) low = mid + 1; else high = mid; }
        return low - 1;
      };
      const area = (end ? areaNodes.at(-1) : areaNodes[Math.max(0, last(areaNodes))])?.dataset.area as ContextArea | undefined;
      const stop = end ? stopNodes.length - 1 : last(stopNodes);
      setHere((now) => (now.area === area && now.stop === stop ? now : { area, stop }));
    };
    let frame = 0, sizing = 0;
    const onScroll = () => { frame ||= requestAnimationFrame(() => { frame = 0; look(); }); };
    const measure = () => {
      view.style.setProperty('--covered', `${covered()}px`);
      setHeight(box.clientHeight - ROOM * 2);
      setRoom(Math.max(0, track.current!.clientHeight - PAD));
      look();
    };
    // A frame later: what it measures moves the strip, which a resize observer may not do to what it watches.
    const sized = new ResizeObserver(() => { cancelAnimationFrame(sizing); sizing = requestAnimationFrame(measure); });
    for (const node of [box, named.current!, track.current!]) sized.observe(node);
    box.addEventListener('scroll', onScroll, { passive: true });
    measure();
    return () => { sized.disconnect(); cancelAnimationFrame(frame); cancelAnimationFrame(sizing); box.removeEventListener('scroll', onScroll); };
  }, [stops]);

  const jumping = useRef(0);
  const jump = (selector: string, fold?: string) => {
    const box = scroller.current;
    if (!box) return;
    const closed = fold ? root.current?.querySelector<HTMLDetailsElement>(fold) : null;
    if (closed) closed.open = true; // its toggle tells the fold, which then draws its text
    cancelAnimationFrame(jumping.current);
    let left = SETTLE, wait = WAIT;
    const go = () => {
      const node = root.current?.querySelector<HTMLElement>(selector);
      if (node) {
        box.scrollTop += node.getBoundingClientRect().top - box.getBoundingClientRect().top - covered() - ROOM;
        left--;
      }
      if (left && --wait) jumping.current = requestAnimationFrame(go); // blocks around it are laid out only now and may move it
    };
    go();
  };

  // Tool cards are marked only while every mark still has its own tick: they would crowd the chat's.
  const marks = useMemo(() => {
    const all = stops.map((block, stop) => ({ block, stop, kind: railKind(block)! }));
    return all.length * TIGHT <= room ? all : all.filter(({ block }) => !block.tools);
  }, [stops, room]);
  const n = marks.length;
  const length = Math.min(room, (n - 1) * TICK);
  const ticks = useMemo(() => railTicks(marks.map((mark) => mark.kind), room / TIGHT), [marks, room]);
  const at = marks.filter((mark) => mark.stop <= here.stop).length - 1; // the mark on screen now, -1 above the first
  const toMark = (index: number) => { if (index >= 0 && index < n) jump(`[data-stop="${marks[index]!.stop}"]`); };

  const [hover, setHover] = useState(-1);
  const pointed = (event: PointerEvent) => {
    const strip = (event.currentTarget as HTMLElement).firstElementChild!.getBoundingClientRect();
    return ticks[railIndex(strip.height ? (event.clientY - strip.top) / strip.height : 0, ticks.length)]!.stop;
  };
  const dragged = useRef(-1);
  const drag = (event: PointerEvent) => {
    const index = pointed(event);
    setHover(index);
    if (dragged.current >= 0 && dragged.current !== index) { dragged.current = index; toMark(index); }
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: n - 1 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    toMark(Math.min(n - 1, Math.max(0, step)));
  };
  /** A mark in words: what it is, then how it begins. */
  const words = (index: number) => {
    const mark = marks[index];
    if (!mark) return undefined;
    const { block, kind } = mark;
    const text = block.line === undefined ? block.body.trim() || block.head : `${block.name} ${block.line}`;
    return `${block.tools ? 'Tool' : KINDS[kind][1]}: ${text}`.slice(0, 120);
  };

  return (
    <nav class="ctx-rail" aria-label="Jump in the context" style={{ '--tall': `${height}px` }}>
      <div class="ctx-stops" ref={named}>
        {areas.map((area) => (
          <button key={area} type="button" class="ctx-stop" aria-current={here.area === area ? 'true' : undefined} onClick={() => jump(`[data-area="${area}"]`)}>
            {area === 'system' ? <>System<span class="ctx-wide"> prompt</span></> : STOPS[area]}{area === 'tools' && tools > 0 && ` ${tools}`}
          </button>
        ))}
        {sections.map(({ name, count }) => (
          <button key={name} type="button" class="ctx-stop" onClick={() => jump(`[data-section="${name}"]`, `details[data-holds~="${name}"]`)}>{STOPS[name]} {count}</button>
        ))}
      </div>
      <div class="ctx-track" ref={track}>
        {n > 1 && room > 0 && (
          <div
            class="ctx-ticks" role="slider" tabIndex={0} aria-label="Messages and tools" aria-orientation="vertical"
            aria-valuemin={1} aria-valuemax={n} aria-valuenow={Math.max(0, at) + 1} aria-valuetext={words(Math.max(0, at))}
            title={words(marks.findIndex((mark) => mark.stop === hover))} onKeyDown={onKeyDown}
            onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); dragged.current = pointed(event); toMark(marks.findIndex((mark) => mark.stop === dragged.current)); }}
            onPointerMove={drag} onPointerUp={() => { dragged.current = -1; }} onPointerCancel={() => { dragged.current = -1; }}
          >
            <div class="ctx-strip" style={{ height: `${length}px` }}>
              {ticks.map((tick) => <i key={tick.at} data-kind={tick.kind} style={{ top: `${tick.at * 100}%` }} />)}
              {at >= 0 && <b style={{ top: `${(at / (n - 1)) * 100}%` }} />}
            </div>
          </div>
        )}
      </div>
      {n > 1 && (
        <div class="ctx-legend" aria-hidden="true">
          {(Object.keys(KINDS) as RailKind[]).map((kind) => <span key={kind}><i data-kind={kind} />{KINDS[kind][0]}</span>)}
        </div>
      )}
    </nav>
  );
}
