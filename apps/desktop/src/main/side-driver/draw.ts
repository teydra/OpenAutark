// `draw` in the person's browser: the strokes of one step with the one mouse, one after another, each at its time – to its
// first point, button down, along it at an even speed, up. The person goes first: their input stops the drawing, and the
// button is let go on every way out.
// Owns: the mouse along the strokes. Never: reads the words of a drawing (runtime tools/draw.ts) or decides whether it may.

import { along, type Point } from '../../shared/model/pointer-motion.ts';
import type { SideActStep } from '../../shared/model/side-browser.ts';
import { SideError } from './cdp.ts';
import { expectTarget } from './describe.ts';
import type { StepContext } from './steps.ts';

export interface DrawHands {
  /** What the points count from: an element's top-left, or the page's. */
  origin: Point;
  view: { width: number; height: number };
  /** The pointer travels there, unpressed. */
  go(to: Point): Promise<void>;
  mouse(params: Record<string, unknown>): Promise<void>;
}

export async function drawStrokes(ctx: StepContext, step: SideActStep, hands: DrawHands): Promise<void> {
  const { origin, view } = hands;
  const strokes = step.strokes!.map((stroke) => ({ ...stroke, points: stroke.points.map(({ x, y }) => ({ x: origin.x + x, y: origin.y + y })) })).sort((a, b) => a.t - b.t);
  const out = strokes.flatMap((stroke) => stroke.points).find(({ x, y }) => x > view.width || y > view.height);
  if (out) throw new SideError(`The point ${Math.round(out.x)},${Math.round(out.y)} is outside the visible page (${Math.round(view.width)}×${Math.round(view.height)}), so nothing was drawn.`);
  const began = ctx.now();
  const personCame = () => ctx.tab.personAt >= began;
  let done = 0;
  const stopped = (why: string, more: { personActive?: true } = {}) => new SideError(`${why}: ${done} of ${strokes.length} strokes drawn – take a snapshot first.`, more);
  for (const { t, d, points } of strokes) {
    const first = points[0]!;
    await hands.go(first);
    const wait = began + t - ctx.now();
    if (wait > 0) await ctx.sleep(wait);
    if (personCame()) throw stopped('The person used this tab', { personActive: true });
    if (ctx.tab.dialog) throw stopped('A dialog of the page opened');
    if (step.expect) await expectTarget(ctx.tab.cdp, step.expect, { point: first }); // Browser-Ask: just before the press
    let at: Point = first;
    ctx.tab.agentDrag(true);
    try {
      await hands.mouse({ type: 'mousePressed', x: at.x, y: at.y, button: 'left', buttons: 1, clickCount: 1 });
      const path = along(points, Math.max(1, d));
      ctx.moved(path, points.length > 1 ? 'drag' : 'click');
      const start = ctx.now();
      for (const move of path) {
        await ctx.sleep(Math.max(0, start + move.t - ctx.now())); // also when late: the page's report of the person gets in
        if (personCame()) break;
        at = { x: move.x, y: move.y };
        void hands.mouse({ type: 'mouseMoved', x: at.x, y: at.y, button: 'left', buttons: 1 }).catch(() => {}); // in order: the release below is processed after them
      }
    } finally {
      await hands.mouse({ type: 'mouseReleased', x: at.x, y: at.y, button: 'left', buttons: 0, clickCount: 1 }).catch(() => {});
      ctx.tab.agentDrag(false);
      ctx.tab.cursors.set(ctx.agentId, { x: at.x, y: at.y });
    }
    if (personCame()) throw stopped('The person used this tab', { personActive: true });
    done += 1;
  }
}
