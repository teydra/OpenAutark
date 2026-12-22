// Lock patterns in an input recording – owner 21.12.2026 (task 2.1.74): a recorded lock pattern replayed its first move
// sideways; the pattern is stored as dots and replayed through the live dot centres once the screen is still.
// The phone no longer keeps the finger's trace over a pattern view. It reads which of the 3×3 dots the view marked
// (cells 1–9 row by row, 1 top-left, 5 centre, 9 bottom-right, in drawing order, the cells the view filled in by itself
// included), the view's element (host) and, where it could, the nine dot centres as shares of the view's box (grid). Where
// the view exposes no dots (Samsung One UI, dotsFrom 'touch'), the person draws on Autark's pad over the view and the phone
// maps the finger's path onto the view's grid; the stroke comes in the same shape, and it is replayed the same way. A
// replay draws one straight line through the dot centres of the view as it is NOW, at a speed that gives every segment at
// least SEGMENT_MS, so AOSP's LockPatternView registers exactly these dots (test/unit/secrets/input-sequence.test.ts
// runs its hit test and gap rule along the planned path). The recorded grid wins over the plain formula: the view puts
// a centre at paddingLeft + col·sqW + sqW/2 with sqW = (w − paddings)/3, so the formula is exact only without padding.
// Review of PR 894 (S1, S2): a lock-screen recording that would enter a wrong pattern on every replay is not stored – an
// older app's finger trace, and a pattern that left the phone locked. One stored before goes in like any other; the
// agent reads that it is such a trace (oldTrace).
// Owns: checking a dots stroke, its points, its replay duration and those two refusals to store.
// Never: puts a dot, a count or an order into a text.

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

/** A finger trace on a phone's lock screen: what app versions before task 2.1.74 stored for a lock pattern. Replayed as
 *  recorded it went sideways at its first move and drew a wrong pattern (S2); today a pattern is stored as dots and a
 *  lock-screen touch as one point. Those older apps also stored a PIN key's tap as two or three points a few pixels
 *  apart: a stroke counts as a trace once its points spread over more than TAP_SPAN of the shorter side, which every
 *  pattern does (four dots or more, a dot's pitch apart) and no tap does. */
const TAP_SPAN = 0.03;
/** Whether a stroke is a drawing: its points spread over more than a tap's jitter, on a surface of w × h pixels. */
export const moves = (p: ReadonlyArray<readonly number[]>, w: number, h: number) =>
  p.some((point) => Math.hypot((point[0] - p[0][0]) * w, (point[1] - p[0][1]) * h) > TAP_SPAN * Math.min(w, h));
const OLD_TRACE = 'it was recorded on the lock screen as a finger trace by an older version of the Autark app, and a trace replayed that way can enter a wrong pattern. Update the app on the phone and ask the person to record it again.';
/** A lock pattern that left the phone locked was a wrong try; kept, every replay would enter it again (S1). */
const FAILED_TRY = 'the phone stayed locked after the recorded pattern, so it was a wrong try. Ask the person to record it again with the pattern that unlocks the phone.';

/**
 * Why a lock-screen recording is not stored, or undefined when it is: `trace` for an older app's
 * finger trace, `failed` for a pattern after which the phone stayed locked (`changes` not true). The reason starts in
 * lower case, so it follows "Nothing was stored: "; it names no dot, count or order.
 */
export function wrongOnLock(
  value: { locked?: boolean; changes?: boolean },
  surface: string,
  screen: { w: number; h: number },
  strokes: ReadonlyArray<{ dots?: unknown; p: ReadonlyArray<readonly number[]> }>,
): { code: 'trace' | 'failed'; reason: string } | undefined {
  if (surface !== 'android' || value.locked !== true) return undefined;
  if (strokes.some((stroke) => stroke.dots === undefined && stroke.p.length > 1 && moves(stroke.p, screen.w, screen.h))) return { code: 'trace', reason: OLD_TRACE };
  if (value.changes !== true && strokes.some((stroke) => stroke.dots !== undefined)) return { code: 'failed', reason: FAILED_TRY };
  return undefined;
}

/** Whether a stored value is such an older finger trace of the lock screen. */
export const oldTrace = (value: { surface: string; locked?: boolean; screen: { w: number; h: number }; strokes: ReadonlyArray<{ dots?: unknown; p: ReadonlyArray<readonly number[]> }> }): boolean =>
  wrongOnLock({ locked: value.locked, changes: true }, value.surface, value.screen, value.strokes)?.code === 'trace';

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
