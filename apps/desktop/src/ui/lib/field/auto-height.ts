// The text field island (Einfach-Runde 2, point 29, 30.11.2026 – lib/field/: auto-height.ts, pick-files.ts, MicCell.tsx,
// Wave.tsx with wave-bars.ts), used by every field that writes: the chat composer, a message's edit, the Tasks page's input
// line and the feedback form. This part: a field grows with its text – one line to start, up to its cap, then it scrolls.
// Before, each of the four wrote it itself (and only the feedback form counted the field's border).
// Owns: the field's height. Never: its text, focus or caret.

import type { RefObject } from 'preact';
import { useLayoutEffect } from 'preact/hooks';

/** 'window': ~40 % of the window (the composers); a number: px; omitted: the stylesheet's max-height caps it. */
export type HeightCap = number | 'window';

const capOf = (cap: HeightCap): number => (cap === 'window' ? Math.round(innerHeight * 0.4) : cap);

/** Fits the field to its text: the stylesheet's height first (its min-height counts), then the text's, border included. */
export function fitHeight(field: HTMLTextAreaElement, cap: HeightCap = Infinity): void {
  field.style.height = '';
  if (!field.scrollHeight) return; // not laid out yet (an overlay that opens after its form): the stylesheet's height holds
  field.style.height = `${Math.min(field.scrollHeight + field.offsetHeight - field.clientHeight, capOf(cap))}px`;
}

/** Fits the field after every render whose `deps` changed (its text, a mode that changes its minimum). */
export function useAutoHeight(field: RefObject<HTMLTextAreaElement | null>, deps: readonly unknown[], cap?: HeightCap): void {
  useLayoutEffect(() => { if (field.current) fitHeight(field.current, cap); }, deps);
}
