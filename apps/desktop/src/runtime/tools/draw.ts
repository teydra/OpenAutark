// The `draw` words of phone.act, computer.act and browser.act: one line after another, the fingers of a line together
// (moonwalk/shapes.ts reads each line); a line `z 300` pauses that long before the next one.
// Owns: the lines in time and what one drawing holds. Never: touches a screen.

import { shapes, type Shape, type ShapeOptions } from '../moonwalk/shapes.ts';
import { MAX_POINTS, MAX_STROKES, REPLAY_MAX_MS } from '../secrets/input-sequence.ts';

/** Between two lines: without it a second tap reads as part of the first. */
const LINE_GAP_MS = 40;

/** The `value` of a draw action, as the three tools' fields say it. */
export const DRAW_WORDS = 'For draw: shapes, one per line, e.g. "circle 540,900 200" or "100,200 300,400 800ms" (devices/phone-use).';

/** The strokes in `words`, points in the caller's pixels, `t` from the start of the first line; a string says what is wrong. */
export function drawing(words: string, options: ShapeOptions = {}): Shape[] | string {
  const all: Shape[] = [];
  let end = 0;
  let pause: number | undefined; // a `z` line: instead of the gap
  for (const [index, line] of words.split('\n').entries()) {
    if (!line.trim()) continue;
    const rest = /^z\s+(\d+)(?:ms)?$/.exec(line.trim());
    if (rest) { pause = (pause ?? 0) + Number(rest[1]); continue; }
    const drawn = shapes(line.trim(), options);
    if (typeof drawn === 'string') return `Line ${index + 1}: ${drawn}`;
    if (drawn.some((stroke) => stroke.points.length > MAX_POINTS)) return `Line ${index + 1} has more than ${MAX_POINTS} points: split it.`;
    const from = end + (pause ?? (all.length && !Math.min(...drawn.map((stroke) => stroke.t)) ? LINE_GAP_MS : 0));
    pause = undefined;
    for (const stroke of drawn) {
      all.push({ t: from + stroke.t, d: stroke.d, points: stroke.points.map(({ x, y }) => ({ x: Math.round(x), y: Math.round(y) })) });
      end = Math.max(end, from + stroke.t + stroke.d);
    }
  }
  if (!all.length) return 'Nothing to draw: write one shape per line.';
  if (all.length > MAX_STROKES || end > REPLAY_MAX_MS) return `One draw holds ${MAX_STROKES} strokes and ${REPLAY_MAX_MS / 1000} s; this has ${all.length} and ${Math.ceil(end / 1000)} s: split it.`;
  return all;
}
