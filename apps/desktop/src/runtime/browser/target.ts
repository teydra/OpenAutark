// Browser-Ask (Konrad 05.12.2026) in an agent's own browser: what a step's element is – the same in-page reader the person's
// browser uses (shared/model/commit-target.ts), run through Playwright's locator.evaluate (or, for keys and typing without a
// target, on the focused element) – and the check right before a step the person agreed to: the element must still read as
// agreed, else nothing is done.
// Owns: reading a target and the expected-target check. Never: acts on the page or decides what a step is (commit-classify.ts).

import { WorkforceError } from '../../shared/errors.ts';
import { DESCRIBE_TARGET, sameTarget, type ExpectedTarget, type TargetRead } from '../../shared/model/commit-target.ts';
import { locate, translateError, type BrowserTarget, type PageLike } from './page.ts';

/** What `target` is (null: nothing is focused, for a step without a target); runs nothing on the page. */
export async function readTarget(page: PageLike, target: BrowserTarget | undefined, timeoutMs: number): Promise<TargetRead | null> {
  try {
    if (!target) {
      if (!page.evaluate) throw new WorkforceError('unavailable', 'This page cannot be read before the step.');
      return await page.evaluate(`(${DESCRIBE_TARGET})(null, true)`) as TargetRead | null;
    }
    const element = locate(page, target);
    if (!element.evaluate) throw new WorkforceError('unavailable', 'This page cannot be read before the step.');
    return await element.evaluate(`(el) => (${DESCRIBE_TARGET})(el, false)`, undefined, { timeout: timeoutMs }) as TargetRead | null;
  } catch (error) {
    throw translateError(error, target);
  }
}

/** What is at a point of the visible page (a draw's stroke presses there). */
export async function readPoint(page: PageLike, { x, y }: { x: number; y: number }): Promise<TargetRead | null> {
  if (!page.evaluate) throw new WorkforceError('unavailable', 'This page cannot be read before the step.');
  return await page.evaluate(`(${DESCRIBE_TARGET})(document.elementFromPoint(${Number(x)}, ${Number(y)}), false)`) as TargetRead | null;
}

/** Throws (nothing is done) unless the target still has the role and name the person was asked about. */
export async function expectTarget(page: PageLike, target: BrowserTarget | undefined, expected: ExpectedTarget, timeoutMs: number, at?: { x: number; y: number }): Promise<void> {
  const read = at ? await readPoint(page, at) : await readTarget(page, target, timeoutMs);
  if (sameTarget(expected, read)) return;
  const was = JSON.stringify(`${expected.role} ${expected.name}`.trim());
  const now = read ? JSON.stringify(`${read.role ?? ''} ${read.name ?? ''}`.trim()) : 'nothing';
  throw new WorkforceError('conflict', `The element is not what the person agreed to any more (it was ${was}, it is ${now}) – nothing was done. Take a new browser.snapshot and ask again.`);
}
