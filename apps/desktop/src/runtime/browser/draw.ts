// `draw` in an agent's own browser: the strokes of one step with Playwright's mouse, one after another, each at its time.
// The button is let go on every way out.
// Owns: the mouse along the strokes. Never: reads the words of a drawing (tools/draw.ts) or decides whether it may.

import { WorkforceError } from '../../shared/errors.ts';
import { along, type Point } from '../../shared/model/pointer-motion.ts';
import type { Shape } from '../moonwalk/shapes.ts';
import { locate, type BrowserTarget, type PageLike } from './page.ts';

interface Element { scrollIntoViewIfNeeded(options: { timeout: number }): Promise<void>; boundingBox(options: { timeout: number }): Promise<Point | null> }
type Mouse = { move(x: number, y: number): Promise<void>; down(): Promise<void>; up(): Promise<void> };

export interface DrawOptions {
  timeoutMs: number;
  /** A reason to stop before the next stroke, if any. */
  stop(): string | undefined;
  /** Browser-Ask: right before a stroke presses at `at`; throws when it may not. */
  agree(at: Point): Promise<void>;
}

/** Points count from `target`'s top-left, else from the visible page's. */
export async function drawOnPage(page: PageLike, strokes: readonly Shape[], target: BrowserTarget | undefined, options: DrawOptions): Promise<void> {
  const mouse = page.mouse as unknown as Mouse;
  let origin: Point = { x: 0, y: 0 };
  if (target) {
    const element = locate(page, target) as unknown as Element;
    await element.scrollIntoViewIfNeeded({ timeout: options.timeoutMs });
    const box = await element.boundingBox({ timeout: options.timeoutMs });
    if (!box) throw new WorkforceError('conflict', 'That element is not visible on the page, so nothing was drawn.');
    origin = box;
  }
  const placed = strokes.map((stroke) => ({ ...stroke, points: stroke.points.map(({ x, y }) => ({ x: origin.x + x, y: origin.y + y })) })).sort((a, b) => a.t - b.t);
  const view = page.viewportSize?.();
  const out = view && placed.flatMap((stroke) => stroke.points).find(({ x, y }) => x < 0 || y < 0 || x > view.width || y > view.height);
  if (out) throw new WorkforceError('bad_request', `The point ${Math.round(out.x)},${Math.round(out.y)} is outside the visible page (${view.width}×${view.height}), so nothing was drawn.`);
  const sleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });
  const began = Date.now();
  let done = 0;
  try {
    for (const { t, d, points } of placed) {
      const wait = began + t - Date.now();
      if (wait > 0) await sleep(wait);
      const reason = options.stop();
      if (reason) throw new WorkforceError('conflict', reason);
      const first = points[0]!;
      await options.agree(first);
      await mouse.move(first.x, first.y);
      await mouse.down();
      try {
        const start = Date.now();
        for (const move of along(points, Math.max(1, d))) {
          const due = start + move.t - Date.now();
          if (due > 0) await sleep(due);
          await mouse.move(move.x, move.y);
        }
      } finally { await mouse.up(); }
      done += 1;
    }
  } catch (error) {
    if (!done) throw error;
    const why = error instanceof Error ? error.message.split('\n')[0]!.slice(0, 600) : String(error);
    throw new WorkforceError(error instanceof WorkforceError ? error.code : 'conflict', `Stopped after ${done} of ${placed.length} strokes (those are drawn). The next one: ${why}`);
  }
}
