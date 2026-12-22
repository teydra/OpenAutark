// The text field island (Einfach-Runde 2, point 29, 30.11.2026 – lib/field/: auto-height.ts, pick-files.ts, MicCell.tsx,
// Wave.tsx with wave-bars.ts), used by every field that writes: the chat composer, a message's edit, the Tasks page's input
// line and the feedback form; and Settings › Security's texts, which stand whole with no cap and fit again on a new width.
// This part: a field grows with its text – one line to start, up to its cap, then it scrolls.
// Before, each of the four wrote it itself (and only the feedback form counted the field's border).
// Owns: the field's height. Never: its text, focus or caret.

import type { RefObject } from 'preact';
import { useLayoutEffect } from 'preact/hooks';

/** 'window': ~40 % of the window (the composers); a number: px; omitted: the stylesheet's max-height caps it. */
export type HeightCap = number | 'window';

const capOf = (cap: HeightCap): number => (cap === 'window' ? Math.round(innerHeight * 0.4) : cap);

/**
 * Fits the field to its text: the stylesheet's height first (its min-height counts), then the text's, border included.
 * `keepPage`: its parent keeps its height while the field is measured, so a page scrolled to its end does not jump as one
 * types – only where the parent is a block the field does not stretch to (in a flex row it would keep the field tall).
 */
export function fitHeight(field: HTMLTextAreaElement, cap: HeightCap = Infinity, keepPage = false): void {
  const holder = keepPage ? field.parentElement : null;
  const kept = holder?.style.minHeight ?? '';
  if (holder) holder.style.minHeight = `${holder.offsetHeight}px`;
  field.style.height = '';
  // not laid out yet (an overlay that opens after its form): the stylesheet's height holds
  if (field.scrollHeight) field.style.height = `${Math.min(field.scrollHeight + field.offsetHeight - field.clientHeight, capOf(cap))}px`;
  if (holder) holder.style.minHeight = kept;
}

/** Fits the field after every render whose `deps` changed (its text, a mode that changes its minimum). */
export function useAutoHeight(field: RefObject<HTMLTextAreaElement | null>, deps: readonly unknown[], cap?: HeightCap, keepPage?: boolean): void {
  useLayoutEffect(() => { if (field.current) fitHeight(field.current, cap, keepPage); }, deps);
}

/**
 * Fits the field again when its width changes – the window resized, a phone turned, a field first laid out after it was
 * filled: the text wraps anew. Its own height changing (fitHeight) is no new width and is let be.
 */
export function useFitOnWidth(field: RefObject<HTMLTextAreaElement | null>, cap?: HeightCap, keepPage?: boolean): void {
  useLayoutEffect(() => {
    const area = field.current;
    if (!area || typeof ResizeObserver === 'undefined') return undefined;
    let width = area.clientWidth;
    let frame = 0;
    const watch = new ResizeObserver(() => {
      if (area.clientWidth === width) return;
      width = area.clientWidth;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => fitHeight(area, cap, keepPage)); // not in the observer itself: a size set there loops
    });
    watch.observe(area);
    return () => { watch.disconnect(); cancelAnimationFrame(frame); };
  }, []);
}
