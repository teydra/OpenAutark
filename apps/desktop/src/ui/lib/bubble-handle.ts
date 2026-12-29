// Owns: pointer capture and reporting the home position. Never: chooses native gestures.
// Both native bubbles snap to their header button. Only the pointer that grabbed it may move or drop it.
import { signal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import type { BubbleHandleState, BubbleHome } from '../../shared/api/desktop.ts';

/** What this PC says about its floating bubble and Moonwalk panel (shell/DesktopBubbleHandle.tsx follows it). */
export const desktopBubble = signal<BubbleHandleState>({ available: false, out: false });

interface Drag {
  move(x: number, y: number): void;
  finish(at?: BubbleHome): boolean; // true: dragged, swallow the ensuing click
}

export function useBubbleHandle(report: ((at: BubbleHome | null) => void) | undefined,
  start: (x: number, y: number, home: () => BubbleHome | undefined) => Drag | undefined, press: () => void) {
  const ref = useRef<HTMLButtonElement>(null);
  const active = useRef<{ id: number; drag: Drag } | null>(null);
  const dragged = useRef(false);
  const home = () => {
    const r = ref.current?.getBoundingClientRect();
    return r && r.width > 0 ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : undefined;
  };
  useEffect(() => {
    if (!report) return;
    let last: BubbleHome | null | undefined;
    const tell = () => {
      const center = home();
      const at = center ? { x: Math.round(center.x), y: Math.round(center.y) } : null;
      if (last !== undefined && last?.x === at?.x && last?.y === at?.y) return;
      report(last = at);
    };
    tell();
    const timer = setInterval(tell, 1000); // also catch layout shifts without a window resize
    window.addEventListener('resize', tell);
    return () => { clearInterval(timer); window.removeEventListener('resize', tell); report(null); };
  }, [report]);

  const finish = (event?: PointerEvent) => {
    const held = active.current;
    if (!held || (event && event.pointerId !== held.id)) return;
    active.current = null;
    dragged.current = held.drag.finish(event?.type === 'pointerup' ? { x: event.clientX, y: event.clientY } : undefined);
  };
  useEffect(() => () => finish(), []);
  return {
    ref,
    onPointerDown(event: PointerEvent) {
      if (event.button !== 0 || !event.isPrimary || active.current) return;
      dragged.current = false;
      const drag = start(event.clientX, event.clientY, home);
      if (!drag) return;
      active.current = { id: event.pointerId, drag };
      ref.current?.setPointerCapture?.(event.pointerId);
    },
    onPointerMove(event: PointerEvent) {
      if (active.current?.id === event.pointerId) active.current.drag.move(event.clientX, event.clientY);
    },
    onPointerUp: finish, onPointerCancel: finish, onLostPointerCapture: finish,
    onClick(event: MouseEvent) {
      if (event.detail === 0 || !dragged.current) press();
      dragged.current = false;
    },
  };
}
