// How wide a slide is on the screen (24.12.2026).
// Owns: that arithmetic. Never: the DOM.

/** Beside and between the slides (file-view-slides.css --slides-edge). */
const EDGE = 10;
/** The widest a slide gets in the list; a wide window shows it alone if it should be larger. */
const WIDEST = 900;
/** From this width on a slide's small print can be read without moving it. */
const READABLE = 700;

export interface Size { width: number; height: number }

export const listWidth = (room: number): number => Math.max(120, Math.min(WIDEST, room - 2 * EDGE));

/** A slide alone: all of it where that is large enough to read, else twice as large, but never higher than the screen. */
export function largeWidth(room: number, high: number, slide: Size): number {
  const shape = slide.width / slide.height;
  const tallest = Math.max(120, high - 2 * EDGE) * shape;
  const whole = Math.max(120, Math.min(room - 2 * EDGE, tallest));
  return whole >= READABLE || room > high ? whole : Math.max(whole, Math.min(whole * 2, tallest));
}
