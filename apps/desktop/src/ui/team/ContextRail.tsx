// The rail beside an agent's context (ContextView.tsx; CEO 18.12.2026: a bar at the side to scroll along and jump with): a named
// stop per area in the text's order and under them a small tick per message – wide ones went to the agent, short ones came from
// it; in a long chat neighbours share a short one. A press jumps, dragging runs along the chat, the arrow keys go message by
// message; the mark shows what is on screen now. It only finds parts of the one text, by the marks on its blocks.
// It stays in view inside whatever scrolls around it (the side panel, the phone's sheet, the Activity page).
// Owns: the rail, where it stands and the jump. Never: draws or changes a block.

import type { RefObject } from 'preact';
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ContextArea, ContextBlock } from '../../shared/text/context-text.ts';
import { railIndex, railTicks } from './context-pieces.ts';

const STOPS: Record<ContextArea, string> = { system: 'System prompt', tools: 'Tools', chat: 'Chat' };
const ROOM = 12; // px above a block after a jump, and the rail's own distance to the edges
const TICK = 12; // px between two ticks while there is room …
const TIGHT = 8; // … and at the least
const SETTLE = 4; // frames a jump holds its block in place

function scrollerOf(node: HTMLElement): HTMLElement {
  for (let up = node.parentElement; up; up = up.parentElement) if (/auto|scroll/.test(getComputedStyle(up).overflowY)) return up;
  return document.documentElement;
}

interface Here { area?: ContextArea; message: number }

export function ContextRail(props: { root: RefObject<HTMLElement>; areas: ContextArea[]; messages: ContextBlock[] }) {
  const { root, areas, messages } = props;
  const scroller = useRef<HTMLElement>();
  const [height, setHeight] = useState(0);
  const [here, setHere] = useState<Here>({ message: -1 });
  const n = messages.length;

  useLayoutEffect(() => {
    const view = root.current!;
    const box = scroller.current = scrollerOf(view);
    const areaNodes = [...view.querySelectorAll<HTMLElement>('[data-area]')];
    const messageNodes = [...view.querySelectorAll<HTMLElement>('[data-stop]')];
    const look = () => {
      const edge = box.getBoundingClientRect().top + ROOM * 3;
      const end = box.scrollTop > 0 && box.scrollTop + box.clientHeight >= box.scrollHeight - 2;
      // The last one that starts above the edge; they stand in order.
      const last = (nodes: HTMLElement[]) => {
        let low = 0, high = nodes.length;
        while (low < high) { const mid = (low + high) >> 1; if (nodes[mid]!.getBoundingClientRect().top <= edge) low = mid + 1; else high = mid; }
        return low - 1;
      };
      const area = (end ? areaNodes.at(-1) : areaNodes[Math.max(0, last(areaNodes))])?.dataset.area as ContextArea | undefined;
      const message = area !== 'chat' ? -1 : end ? messageNodes.length - 1 : last(messageNodes);
      setHere((now) => (now.area === area && now.message === message ? now : { area, message }));
    };
    let frame = 0;
    const onScroll = () => { frame ||= requestAnimationFrame(() => { frame = 0; look(); }); };
    const sized = new ResizeObserver(() => { setHeight(box.clientHeight - ROOM * 2); look(); });
    sized.observe(box);
    box.addEventListener('scroll', onScroll, { passive: true });
    look();
    return () => { sized.disconnect(); cancelAnimationFrame(frame); box.removeEventListener('scroll', onScroll); };
  }, [messages]);

  const jumping = useRef(0);
  const jump = (selector: string) => {
    const box = scroller.current, node = root.current?.querySelector<HTMLElement>(selector);
    if (!box || !node) return;
    cancelAnimationFrame(jumping.current);
    let left = SETTLE;
    const go = () => {
      box.scrollTop += node.getBoundingClientRect().top - box.getBoundingClientRect().top - ROOM;
      if (--left) jumping.current = requestAnimationFrame(go); // blocks around it are laid out only now and may move it
    };
    go();
  };
  const toMessage = (index: number) => { if (index >= 0 && index < n) jump(`[data-stop="${index}"]`); };

  // The room under the named stops; few messages keep their ticks close together.
  const room = Math.max(0, height - areas.length * 28 - ROOM);
  const length = Math.min(room, (n - 1) * TICK);
  const ticks = useMemo(() => railTicks(messages.map((block) => block.kind === 'user'), room / TIGHT), [messages, room]);
  const [hover, setHover] = useState(-1);
  const pointed = (event: PointerEvent) => {
    const strip = (event.currentTarget as HTMLElement).firstElementChild!.getBoundingClientRect();
    return railIndex(strip.height ? (event.clientY - strip.top) / strip.height : 0, n);
  };
  const dragged = useRef(-1);
  const drag = (event: PointerEvent) => {
    const index = pointed(event);
    setHover(index);
    if (dragged.current >= 0 && dragged.current !== index) { dragged.current = index; toMessage(index); }
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowDown: here.message + 1, ArrowUp: here.message - 1, Home: 0, End: n - 1 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    toMessage(Math.min(n - 1, Math.max(0, step)));
  };
  const line = (index: number) => { const block = messages[index]; return block && `${block.title}: ${block.text.trim().slice(0, 120)}`; };
  const at = n > 1 ? here.message / (n - 1) : 0;

  return (
    <nav class="ctx-rail" aria-label="Jump in the context" style={{ height: `${height}px` }}>
      {areas.map((area) => (
        <button key={area} type="button" class="ctx-stop" aria-current={here.area === area ? 'true' : undefined} onClick={() => jump(`[data-area="${area}"]`)}>{STOPS[area]}</button>
      ))}
      {n > 1 && room > 0 && (
        <div
          class="ctx-ticks" role="slider" tabIndex={0} aria-label="Messages" aria-orientation="vertical"
          aria-valuemin={1} aria-valuemax={n} aria-valuenow={Math.max(0, here.message) + 1} aria-valuetext={line(Math.max(0, here.message))}
          title={line(hover)} onKeyDown={onKeyDown}
          onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); dragged.current = pointed(event); toMessage(dragged.current); }}
          onPointerMove={drag} onPointerUp={() => { dragged.current = -1; }} onPointerCancel={() => { dragged.current = -1; }}
        >
          <div class="ctx-strip" style={{ height: `${length}px` }}>
            {ticks.map((tick) => <i key={tick.at} class={tick.user ? 'user' : ''} style={{ top: `${tick.at * 100}%` }} />)}
            {here.message >= 0 && <b style={{ top: `${at * 100}%` }} />}
          </div>
        </div>
      )}
    </nav>
  );
}
