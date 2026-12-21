// Lock patterns in an input recording – owner 21.12.2026 (task 2.1.74): a recorded lock pattern replayed its first move
// sideways; the pattern is stored as dots and replayed through the live dot centres once the screen is still.
// The phone no longer keeps the finger's trace over a pattern view. It reads which of the 3×3 dots the view marked
// (cells 1–9 row by row, 1 top-left, 5 centre, 9 bottom-right, in drawing order, the cells the view filled in by itself
// included), the view's element (host) and, where it could, the nine dot centres as shares of the view's box (grid). A
// replay draws one straight line through the dot centres of the view as it is NOW, at a speed that gives every segment at
// least SEGMENT_MS, so AOSP's LockPatternView registers exactly these dots (test/unit/secrets/input-sequence.test.ts
// runs its hit test and gap rule along the planned path). The recorded grid wins over the plain formula: the view puts
// a centre at paddingLeft + col·sqW + sqW/2 with sqW = (w − paddings)/3, so the formula is exact only without padding.
// Owns: checking a dots stroke, its points and its replay duration. Never: puts a dot, a count or an order into a text.

import { WorkforceError } from '../../shared/errors.ts';
import type { Box } from './input-sequence.ts';

/** What a pattern stroke carries besides t and d (its p stays empty). */
export interface PatternParts { dots: number[]; host: number; grid?: number[] }
/** Every segment of a replayed pattern takes at least this long, and the finger moves at most MAX_SPEED px per ms. */
export const SEGMENT_MS = 150;
export const MAX_SPEED = 1;

const BAD = 'The phone reported a lock pattern Autark cannot read, so nothing was stored. Ask the person to record it again.';

/**
 * The pattern parts of a raw stroke, checked: undefined when the stroke is no pattern (no `dots`); throws when it claims
 * to be one but its dots (integers 1–9, distinct, 4–9 of them) or its host (an index into the elements) are not sound –
 * a pattern stored half would enter a wrong one. A grid that is not 18 shares in 0–1 is dropped (the formula takes over).
 */
export function patternOf(stroke: { dots?: unknown; host?: unknown; grid?: unknown }, elementCount: number): PatternParts | undefined {
  if (stroke?.dots === undefined || stroke.dots === null) return undefined;
  const dots = stroke.dots;
  if (!Array.isArray(dots) || dots.length < 4 || dots.length > 9
    || !dots.every((dot) => Number.isInteger(dot) && dot >= 1 && dot <= 9) || new Set(dots).size !== dots.length) {
    throw new WorkforceError('bad_request', BAD);
  }
  const host = stroke.host;
  if (!Number.isInteger(host) || (host as number) < 0 || (host as number) >= elementCount) throw new WorkforceError('bad_request', BAD);
  const grid = stroke.grid;
  const sound = Array.isArray(grid) && grid.length === 18 && grid.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1);
  return { dots: [...dots] as number[], host: host as number, ...(sound ? { grid: (grid as number[]).map((n) => Math.round(n * 10_000) / 10_000) } : {}) };
}

/** The centres of the stroke's dots, in drawing order, on the host's box `b` in pixels (rounded to whole pixels). */
export function dotCentres(stroke: Pick<PatternParts, 'dots' | 'grid'>, b: Box): Array<{ x: number; y: number }> {
  const [left, top, right, bottom] = b;
  const w = right - left, h = bottom - top;
  return stroke.dots.map((dot) => {
    const i = dot - 1;
    const fx = stroke.grid ? stroke.grid[2 * i] : (2 * (i % 3) + 1) / 6;
    const fy = stroke.grid ? stroke.grid[2 * i + 1] : (2 * Math.floor(i / 3) + 1) / 6;
    return { x: Math.round(left + fx * w), y: Math.round(top + fy * h) };
  });
}

/**
 * How long the finger takes along these points at one uniform speed: at most MAX_SPEED, and slow enough that the shortest
 * segment takes SEGMENT_MS (a quick flick past a dot is where the view misses one). Rounded up, so no segment falls short.
 */
export function patternMs(points: ReadonlyArray<{ x: number; y: number }>): number {
  const lengths = points.slice(1).map((point, i) => Math.hypot(point.x - points[i].x, point.y - points[i].y));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  const shortest = Math.min(...lengths.filter((length) => length > 0));
  if (!(total > 0) || !Number.isFinite(shortest)) return SEGMENT_MS;
  const speed = Math.min(MAX_SPEED, shortest / SEGMENT_MS);
  return Math.ceil(total / speed);
}

/**
 * The strokes with the durations a replay gives them (`durations[i]`, a pattern's patternMs): a stroke after one that now
 * runs longer than it did starts that much later, so a pause after it is kept and two strokes never overlap.
 */
export function retimed<T extends { t: number; d: number }>(strokes: readonly T[], durations: readonly number[]): Array<{ t: number; d: number }> {
  let extra = 0;
  return strokes.map((stroke, i) => {
    const out = { t: stroke.t + extra, d: durations[i] };
    extra += Math.max(0, durations[i] - stroke.d);
    return out;
  });
}
