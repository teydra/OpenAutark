// Browser-Ask (Konrad 05.12.2026): what a step's element is, read in the tab's page with the one in-page reader both drivers
// share (shared/model/commit-target.ts) – by node, by point, or the focused element a key press or typing goes to. `describe`
// answers the runtime before it asks the person; `expectTarget` is the driver's check right before a step the person agreed
// to runs: the element must still read as agreed, else nothing is done.
// Owns: the three ways to read and the expected-target check. Never: acts on the page or decides what a step is.

import { DESCRIBE_TARGET, sameTarget, type ExpectedTarget, type TargetRead } from '../../shared/model/commit-target.ts';
import { SideError, type TabCdp } from './cdp.ts';

const FN = `function () { return (${DESCRIBE_TARGET})(this, false); }`;

/** A resolved node (its object id), a viewport point, or – none given – the focused element. */
export type StepAt = { objectId: string } | { point: { x: number; y: number } } | undefined;

export function readAt(cdp: TabCdp, at: StepAt): Promise<TargetRead | null> {
  if (at && 'objectId' in at) return cdp.callOn<TargetRead | null>(at.objectId, FN);
  if (at) return cdp.inWorld<TargetRead | null>(`(${DESCRIBE_TARGET})(document.elementFromPoint(${Number(at.point.x)}, ${Number(at.point.y)}), false)`);
  return cdp.inWorld<TargetRead | null>(`(${DESCRIBE_TARGET})(null, true)`);
}

/** Throws (nothing is done) unless the element still has the role and name the person was asked about. */
export async function expectTarget(cdp: TabCdp, expected: ExpectedTarget, at: StepAt): Promise<void> {
  const read = await readAt(cdp, at);
  if (sameTarget(expected, read)) return;
  const was = JSON.stringify(`${expected.role} ${expected.name}`.trim());
  const now = read ? JSON.stringify(`${read.role ?? ''} ${read.name ?? ''}`.trim()) : 'nothing';
  throw new SideError(`The element is not what the person agreed to any more (it was ${was}, it is ${now}) – nothing was done. Take a new snapshot and ask again.`);
}
