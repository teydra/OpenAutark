// Two fingers, or Ctrl and the wheel, zoom what a view scrolls (24.12.2026). The page is laid out by one number, the element's
// --zoom: a step of the gesture changes only that and never draws the content again, however many pages there are. The point
// between the fingers stays under them, also while they move. `settled` follows once the fingers rest; then the content is drawn anew, sharp.
// Owns: that gesture and --zoom. Never: what is zoomed, or how it is drawn.

import { useEffect, useRef, useState } from 'preact/hooks';
import { scrollAfter, zoomWithin } from './pages.ts';

/** How long the fingers rest before the content is drawn for the new zoom. */
const REST_MS = 180;

interface Point { x: number; y: number }

/** Zooms the scrolling element in `view`, down to `least`; everything in it, edges and gaps too, must grow with var(--zoom). */
export function useZoom(view: { current: HTMLElement | null }, least = 1, centeredWidth = Infinity): { settled: number } {
  const [settled, setSettled] = useState(1);
  const now = useRef(1);
  useEffect(() => {
    const host = view.current!;
    let rest: ReturnType<typeof setTimeout> | undefined;
    // At first, a short page may not scroll at all. Remember the original point, not the one
    // left under the fingers after the browser has limited each step to the available scroll.
    const inset = (zoom: number) => Math.max(0, (host.clientWidth - centeredWidth * zoom) / 2);
    const anchor = (point: Point) => {
      const box = host.getBoundingClientRect();
      return { x: host.scrollLeft + point.x - box.left - inset(now.current), y: host.scrollTop + point.y - box.top, zoom: now.current };
    };
    const zoomAt = (next: number, from: ReturnType<typeof anchor>, to: Point) => {
      const zoom = zoomWithin(next, least);
      const ratio = zoom / from.zoom;
      const box = host.getBoundingClientRect();
      const left = scrollAfter(0, from.x, ratio, to.x - box.left - inset(zoom));
      const top = scrollAfter(0, from.y, ratio, to.y - box.top);
      now.current = zoom;
      host.style.setProperty('--zoom', String(zoom));
      host.scrollTo({ left, top, behavior: 'instant' });
      clearTimeout(rest);
      rest = setTimeout(() => setSettled(zoom), REST_MS);
    };
    let first: { apart: number; at: ReturnType<typeof anchor> } | null = null; // null while there are not two fingers
    const fingers = ({ touches: [one, two] }: TouchEvent) => ({
      apart: Math.hypot(one!.clientX - two!.clientX, one!.clientY - two!.clientY),
      middle: { x: (one!.clientX + two!.clientX) / 2, y: (one!.clientY + two!.clientY) / 2 },
    });
    const start = (event: TouchEvent) => {
      if (event.touches.length !== 2) { first = null; return; }
      const { apart, middle } = fingers(event);
      first = { apart, at: anchor(middle) };
    };
    const move = (event: TouchEvent) => {
      if (event.touches.length !== 2 || !first) return;
      if (event.cancelable) event.preventDefault(); // the app's page stays as it is; only this content grows
      const next = fingers(event);
      zoomAt(first.at.zoom * (next.apart / Math.max(1, first.apart)), first.at, next.middle);
    };
    let wheelFrom: { point: Point; at: ReturnType<typeof anchor>; time: number } | null = null;
    const wheel = (event: WheelEvent) => { // also two fingers on a touchpad
      if (!event.ctrlKey) return;
      event.preventDefault();
      const point = { x: event.clientX, y: event.clientY };
      if (!wheelFrom || event.timeStamp - wheelFrom.time > REST_MS || point.x !== wheelFrom.point.x || point.y !== wheelFrom.point.y) {
        wheelFrom = { point, at: anchor(point), time: event.timeStamp };
      }
      wheelFrom.time = event.timeStamp;
      zoomAt(now.current * Math.exp(-event.deltaY / 300), wheelFrom.at, point);
    };
    host.addEventListener('touchstart', start, { passive: true });
    host.addEventListener('touchcancel', start, { passive: true });
    host.addEventListener('touchend', start, { passive: true });
    host.addEventListener('touchmove', move, { passive: false });
    host.addEventListener('wheel', wheel, { passive: false });
    return () => {
      clearTimeout(rest);
      host.removeEventListener('touchstart', start);
      host.removeEventListener('touchcancel', start);
      host.removeEventListener('touchend', start);
      host.removeEventListener('touchmove', move);
      host.removeEventListener('wheel', wheel);
    };
  }, []);
  return { settled };
}
