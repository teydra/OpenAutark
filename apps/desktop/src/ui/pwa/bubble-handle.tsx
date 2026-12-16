// Owner 19.11.2026: "the way back" to the Android app's to-do bubble – a round icon that looks like the bubble itself (the
// dark round dot with the white Autark mark, phoneuse/TodoButton.java) in the lead cell of the phone's top row, left of
// the section title (lib/header.tsx places it where a phone row has no Back). Grabbed and pulled a little away
// (bubble-pull.ts) the bubble comes out under the finger and follows it until the finger lifts; a press without a drag
// (a keyboard, a screen reader) brings it out at its last place. While the bubble is out the icon is faint, pulls
// nothing (one bubble) and a tap puts the bubble back in ({t:'bubble.back'}; S9 16.12.2026: the icon is its one switch). It shows only where the app said it has phone use ({t:'bubble.state'}, native-port.ts) – never
// in a browser, the iPhone web app or a build without phone use.
// Owns: the icon, its gesture's wiring to the port and the state signal. Never: the bubble (the app) or the header's grid.

import { signal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { BUBBLE_BG, MARK_PATHS } from '../../shared/brand/autark-mark.ts';
import type { HeaderCell } from '../lib/header-model.ts';
import { onNative, sendNative } from './native-port.ts';
import { ICON_SIZE, bubbleStateOf, startPull, type BubbleState } from './bubble-pull.ts';

/** What the app said last: whether it has phone use and whether the bubble is out. */
export const bubbleState = signal<BubbleState>({ available: false, out: false });

if (typeof window !== 'undefined') onNative('bubble.state', (msg) => { bubbleState.value = bubbleStateOf(msg); });

/** The phone row's lead while the app has phone use and the row has no Back; else undefined (reads the signal). */
export function bubbleLead(): HeaderCell | undefined {
  return bubbleState.value.available ? LEAD : undefined;
}

const LEAD: HeaderCell = { id: 'bubble', slot: <BubbleHandle /> };

function BubbleHandle() {
  const { out } = bubbleState.value;
  const pull = useRef<ReturnType<typeof startPull> | null>(null);
  const dragged = useRef(false);
  const button = useRef<HTMLButtonElement | null>(null);
  // The app learns where the icon sits (CSS px; the bubble's own drag clicks in there, TodoButton): when it shows, moves or goes.
  useEffect(() => {
    let last = '';
    const say = () => {
      const r = button.current?.getBoundingClientRect();
      const next = r && r.width > 0 ? { t: 'bubble.home' as const, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : { t: 'bubble.home' as const };
      const key = JSON.stringify(next);
      if (key !== last) { last = key; sendNative(next); }
    };
    say();
    const timer = window.setInterval(say, 1000); // the row may scroll or resize; a cheap message only when the place changed
    window.addEventListener('resize', say);
    return () => { window.clearInterval(timer); window.removeEventListener('resize', say); sendNative({ t: 'bubble.home' }); };
  }, []);
  const step = (event: PointerEvent, kind: 'move' | 'up' | 'cancel') => {
    const gesture = pull.current;
    if (!gesture) return;
    const next = kind === 'move' ? gesture.move(event.clientX, event.clientY) : kind === 'up' ? gesture.up(event.clientX, event.clientY) : gesture.cancel(); // a cancel's own place may not be the finger's
    if (next) sendNative(next);
    if (kind !== 'move') { dragged.current = gesture.pulled; pull.current = null; }
  };
  return (
    <button
      ref={button} type="button" class="bubble-handle" aria-label={out ? 'Put your bubble back' : 'Pull your bubble out'} aria-pressed={out}
      title={out ? 'Put your bubble back' : 'Pull out your bubble'}
      style={{
        width: `${ICON_SIZE}px`, height: `${ICON_SIZE}px`, margin: 0, padding: 0, border: 0, borderRadius: '50%', background: BUBBLE_BG,
        display: 'grid', placeItems: 'center', touchAction: 'none', opacity: out ? 0.35 : 1, cursor: out ? 'pointer' : 'grab',
      }}
      onPointerDown={(event) => {
        if (out) return;
        dragged.current = false;
        pull.current = startPull(event.clientX, event.clientY, () => { const r = button.current?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : undefined; });
        (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
      }}
      onPointerMove={(event) => step(event, 'move')}
      onPointerUp={(event) => step(event, 'up')}
      onPointerCancel={(event) => step(event, 'cancel')}
      onClick={() => { if (!dragged.current) sendNative({ t: out ? 'bubble.back' : 'bubble.pull' }); dragged.current = false; }}
    >
      <svg width="20" height="20" viewBox="0 0 512 512" aria-hidden="true">
        {MARK_PATHS.map((d) => <path fill="#fff" d={d} />)}
      </svg>
    </button>
  );
}
