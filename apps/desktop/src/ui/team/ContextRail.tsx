// The rail beside an agent's context (ContextView.tsx; CEO 18.12.2026: a bar at the side to scroll along and jump with): a named
// stop per area in the text's order, one for the skills and one for the models (CEO 25.12.2026), each with how many, and a
// small tick per stretch of the chat that differs by length and shape – a person's line, other text to the agent, the
// agent's own words, a tool call, its result (CEO 25.12.2026: "die Balken sind immer gleich"). In a long chat neighbours
// share a tick, which takes the most telling of them and jumps to that one. A press jumps, dragging runs along, the arrow
// keys go one by one; the frame shows what is on screen now, and one named stop is marked: the skills' or the models' while
// their list is there, else the area's. It only finds parts of the one text, by the marks on its blocks.
// At a phone's width the names stand in a row over the text and the ticks in a thin strip at its side (activity.css).
// It stays in view inside whatever scrolls around it (the side panel, the phone's sheet, the Activity page).
// Owns: the rail, where it stands and the jump. Never: draws or changes a block (a fold it jumps into, it opens).

import type { RefObject } from 'preact';
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ContextArea, ContextBlock, LiveSection } from '../../shared/text/context-text.ts';
import { railIndex, railKind, railTicks, type RailKind } from './context-pieces.ts';

const STOPS: Record<Named, string> = { system: 'System prompt', tools: 'Tools', chat: 'Chat', skills: 'Skills', models: 'Models' };
const KINDS: Record<RailKind, [string, string]> = {
  person: ['Person', 'A person'], input: ['Other input', 'To the agent'], own: ['Agent', 'The agent'], call: ['Call', 'Tool call'], result: ['Result', 'Tool result'],
};
const ROOM = 12; // px above a block after a jump, and the rail's own distance to the edges
const PAD = 12; // px the tick strip keeps free above and below its ticks
const TICK = 12; // px between two ticks while there is room …
const TIGHT = 8; // … and at the least
const SETTLE = 8; // frames a block stands still before a jump lets go of it …
const LONGEST = 45; // … and the most it holds on, also while a fold draws its text
const SCROLLS = new Set(['PageDown', 'PageUp', 'Home', 'End', 'ArrowDown', 'ArrowUp', ' ']);

function scrollerOf(node: HTMLElement): HTMLElement {
  for (let up = node.parentElement; up; up = up.parentElement) if (/auto|scroll/.test(getComputedStyle(up).overflowY)) return up;
  return document.documentElement;
}

type Named = ContextArea | LiveSection['name'];
/** `named`: the named stop on screen; `stop`: the last marked block that begins above the top edge. */
interface Here { named?: Named; stop: number }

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

  const looked = useRef(() => {});
  const jumping = useRef(0); // the frame a running jump waits for
  const pressed = useRef<Named>(); // the named stop of the last jump, while the text stands where that left it

  useLayoutEffect(() => {
    const view = root.current!;
    const box = scroller.current = scrollerOf(view);
    const areaNodes = [...view.querySelectorAll<HTMLElement>('[data-area]')];
    const stopNodes = [...view.querySelectorAll<HTMLElement>('[data-stop]')];
    const look = () => {
      const edge = box.getBoundingClientRect().top + covered() + ROOM * 3;
      const bottom = box.scrollTop + box.clientHeight >= box.scrollHeight - 2, end = box.scrollTop > 0 && bottom;
      // The last one that starts above the edge; they stand in order.
      const last = (nodes: HTMLElement[]) => {
        let low = 0, high = nodes.length;
        while (low < high) { const mid = (low + high) >> 1; if (nodes[mid]!.getBoundingClientRect().top <= edge) low = mid + 1; else high = mid; }
        return low - 1;
      };
      const area = (end ? areaNodes.at(-1) : areaNodes[Math.max(0, last(areaNodes))])?.dataset.area as ContextArea | undefined;
      // The skills or the models while the edge stands in them; read afresh, because a fold draws its text only once it opens.
      const lists = [...view.querySelectorAll<HTMLElement>('[data-in]')], list = lists[last(lists)];
      const section = list && list.getBoundingClientRect().bottom > edge ? list.dataset.in as Named : undefined;
      // Where the text ends before a pressed one reaches the top, that one is still what was asked for.
      if (!bottom && !jumping.current) pressed.current = undefined;
      const named = (bottom && pressed.current) || section || area;
      const stop = end ? stopNodes.length - 1 : last(stopNodes);
      setHere((now) => (now.named === named && now.stop === stop ? now : { named, stop }));
    };
    looked.current = look;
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
    // Whoever scrolls by hand while a jump still holds its block has the say: a wheel, a press on the text or the scrollbar,
    // a key that scrolls. Only ticks jump on pointerdown; a swipe may start over a button without ever clicking it.
    const letGo = () => {
      if (!jumping.current) return;
      cancelAnimationFrame(jumping.current);
      jumping.current = 0;
      pressed.current = undefined; // a scroll straight to the bottom must not keep the interrupted stop marked
      onScroll();
    };
    const onPress = (event: Event) => { if (!(event.target as Element).closest('.ctx-ticks')) letGo(); };
    const onKey = (event: KeyboardEvent) => { if (SCROLLS.has(event.key) && !event.defaultPrevented) letGo(); };
    box.addEventListener('scroll', onScroll, { passive: true });
    box.addEventListener('wheel', letGo, { passive: true });
    box.addEventListener('pointerdown', onPress);
    document.addEventListener('keydown', onKey); // with nothing focused in it, a key that scrolls the text never passes through it
    view.addEventListener('toggle', onScroll, true); // a fold opened or closed by hand moves the text without a scroll
    measure();
    return () => {
      sized.disconnect(); cancelAnimationFrame(frame); cancelAnimationFrame(sizing);
      box.removeEventListener('scroll', onScroll); view.removeEventListener('toggle', onScroll, true);
      box.removeEventListener('wheel', letGo); box.removeEventListener('pointerdown', onPress); document.removeEventListener('keydown', onKey);
    };
  }, [stops]);

  useLayoutEffect(() => () => cancelAnimationFrame(jumping.current), []);

  const jump = (selector: string, name?: Named, fold?: string) => {
    const box = scroller.current;
    if (!box) return;
    pressed.current = name;
    const closed = fold ? root.current?.querySelector<HTMLDetailsElement>(fold) : null;
    if (closed) closed.open = true; // its toggle tells the fold, which then draws its text
    cancelAnimationFrame(jumping.current);
    let still = 0, left = LONGEST;
    const go = () => {
      const node = root.current?.querySelector<HTMLElement>(selector), from = box.scrollTop;
      if (node) box.scrollTop += node.getBoundingClientRect().top - box.getBoundingClientRect().top - covered() - ROOM;
      // The blocks around it are laid out only now, over several frames, and each may move it.
      still = node && box.scrollTop === from ? still + 1 : 0;
      if (still < SETTLE && --left) jumping.current = requestAnimationFrame(go);
      else { jumping.current = 0; looked.current(); } // at the text's end a jump may not scroll at all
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
  /** The mark (its place in `marks`) a press at this height means. */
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
          <button key={area} type="button" class="ctx-stop" aria-current={here.named === area ? 'true' : undefined} onClick={() => jump(`[data-area="${area}"]`, area)}>
            {area === 'system' ? <>System<span class="ctx-wide"> prompt</span></> : STOPS[area]}{area === 'tools' && tools > 0 && ` ${tools}`}
          </button>
        ))}
        {sections.map(({ name, count }) => (
          <button key={name} type="button" class="ctx-stop" aria-current={here.named === name ? 'true' : undefined} onClick={() => jump(`[data-section="${name}"]`, name, `details[data-holds~="${name}"]`)}>
            {STOPS[name]} {count}
          </button>
        ))}
      </div>
      <div class="ctx-track" ref={track}>
        {n > 1 && room > 0 && (
          <div
            class="ctx-ticks" role="slider" tabIndex={0} aria-label="Messages and tools" aria-orientation="vertical"
            aria-valuemin={1} aria-valuemax={n} aria-valuenow={Math.max(0, at) + 1} aria-valuetext={words(Math.max(0, at))}
            title={words(hover)} onKeyDown={onKeyDown}
            onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); dragged.current = pointed(event); toMark(dragged.current); }}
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
          {/* In a long chat every result shares its tick with a call: its name then only keeps its place. */}
          {(Object.keys(KINDS) as RailKind[]).map((kind) => <span key={kind} style={{ visibility: kind === 'result' && !ticks.some((tick) => tick.kind === kind) ? 'hidden' : undefined }}><i data-kind={kind} />{KINDS[kind][0]}</span>)}
        </div>
      )}
    </nav>
  );
}
