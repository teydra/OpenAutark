// The steps of browser.act in an agent's own browser: one batch on one tab, one after another with Playwright's own
// waiting, no fixed pause between them; stops at the first failing step or when `stop` says why (the person took the
// browser over). A step with `secretId` gets the stored value at fill time. service.ts takes the one snapshot afterwards.
// Owns: the step loop. Never: takes snapshots or opens pages.

import type { MotionStyle } from '../../shared/model/pointer-motion.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { PointerMove } from './motion.ts';
import { hostOf, locate, perform, translateError, type BrowserAction, type BrowserTarget, type PageLike } from './page.ts';
import { expectTarget } from './target.ts';
import { drawOnPage } from './draw.ts';
import type { Shape } from '../moonwalk/shapes.ts';
import type { ExpectedTarget } from '../../shared/model/commit-target.ts';

/** One step of browser.act (`secretId`: fill or type a stored secret). */
export interface BatchStep { action: BrowserAction; target?: BrowserTarget; value?: string; secretId?: string; values?: string[]; key?: string; files?: string[]; amount?: number; offset?: { x: number; y: number }; strokes?: Shape[] }

/** fb_1m7mtty0aszywt5y0 (17.11.2026): a click or hover at a point inside the element (CSS px from its top-left) – an image
 *  CAPTCHA's tile inside its iframe, a canvas. Playwright's own `position` option, so its waiting and checks stay. */
const AT_POINT: ReadonlySet<BrowserAction> = new Set(['click', 'double_click', 'right_click', 'hover']);
type PointOptions = { timeout?: number; button?: 'left' | 'right'; position: { x: number; y: number } };
async function atPoint(page: PageLike, step: BatchStep, timeout: number, stop: () => string | undefined): Promise<void> {
  if (!step.target) throw new WorkforceError('bad_request', 'In my own browser a point (x, y) is inside an element: name it (ref, role, label, text or css).');
  const element = locate(page, step.target) as unknown as {
    click(options: PointOptions): Promise<void>; dblclick(options: PointOptions): Promise<void>; hover(options: PointOptions): Promise<void>;
    boundingBox?(options?: { timeout?: number }): Promise<{ width: number; height: number } | null>;
  };
  const box = await element.boundingBox?.({ timeout }).catch(() => null);
  if (box && (step.offset!.x >= box.width || step.offset!.y >= box.height)) {
    throw new WorkforceError('bad_request', `The point ${Math.round(step.offset!.x)},${Math.round(step.offset!.y)} is outside the element (${Math.round(box.width)}×${Math.round(box.height)}).`);
  }
  const reason = stop(); // the person may have taken over while the box was measured
  if (reason) throw new WorkforceError('conflict', reason);
  const options: PointOptions = { timeout, position: step.offset! };
  if (step.action === 'double_click') return element.dblclick(options);
  if (step.action === 'hover') return element.hover(options);
  return element.click({ ...options, ...(step.action === 'right_click' ? { button: 'right' } : {}) });
}

export interface StepRun {
  done: number;
  /** Why step `done + 1` failed (the batch stopped there). */
  failure?: string;
  points: Array<PointerMove & { tab: string }>;
}

export interface StepOptions {
  tab: string;
  motion: MotionStyle;
  /** The person's `pointer.pace` (undefined: the way's default, pointer-pace.ts). */
  pace?: number;
  timeoutMs: number;
  /** An upload path checked to be inside the workspace. */
  file(path: string): string;
  /** A stored secret's value for the page's host. */
  secret?(id: string, host: string): Promise<string>;
  /** A reason to stop before the next step, if any. */
  stop(): string | undefined;
  /**
   * Browser-Ask (commit-gate.ts): runs right before step `index` – it may ask the person, and throws to stop the batch with its
   * sentence. The target it returns was agreed to: it is read once more just before the step, which does nothing if it changed.
   */
  before?(index: number, step: BatchStep, page: PageLike, timeoutMs: number, at?: { x: number; y: number }): Promise<ExpectedTarget | undefined>;
}

export async function runSteps(page: PageLike, steps: readonly BatchStep[], options: StepOptions): Promise<StepRun> {
  const points: StepRun['points'] = [];
  let done = 0;
  for (const step of steps) {
    try {
      const reason = options.stop();
      if (reason) throw new WorkforceError('conflict', reason);
      if (page.isClosed()) throw new WorkforceError('not_found', 'The tab closed.');
      if (step.strokes) { // each stroke is agreed to where it presses, right before it does
        await drawOnPage(page, step.strokes, step.target, { timeoutMs: options.timeoutMs, stop: options.stop, agree: async (at) => {
          const agreed = await options.before?.(done, step, page, options.timeoutMs, at);
          if (agreed) await expectTarget(page, undefined, agreed, options.timeoutMs, at);
        } });
        done++;
        await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => undefined);
        continue;
      }
      const agreed = await options.before?.(done, step, page, options.timeoutMs);
      if (agreed) await expectTarget(page, step.target, agreed, options.timeoutMs);
      let value = step.value;
      if (step.secretId) {
        if (!options.secret) throw new WorkforceError('unavailable', 'Stored secrets cannot be filled here.');
        if (step.action !== 'fill' && step.action !== 'type') throw new WorkforceError('bad_request', 'A stored secret is used with fill or type.');
        value = await options.secret(step.secretId, hostOf(page.url()));
      }
      if (step.offset && AT_POINT.has(step.action)) {
        await atPoint(page, step, options.timeoutMs, options.stop);
        done++;
        await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => undefined);
        continue;
      }
      const files = step.files?.map((file) => options.file(file));
      const point = await perform(page, { ...step, value, files, timeoutMs: options.timeoutMs, motion: options.motion, pace: options.pace });
      if (point) points.push({ ...point, tab: options.tab });
      done++;
      await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => undefined);
    } catch (error) {
      return { done, failure: translateError(error, step.target).message, points };
    }
  }
  return { done, points };
}
