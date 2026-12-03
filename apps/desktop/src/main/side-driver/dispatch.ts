import { dispatchBoundary, type ProtectedBoundary } from '../../shared/model/browser-dispatch-boundary.ts';
/** The shared dispatch seam used by chat/global step execution. */
export function dispatchSideStep<S>(step: S, boundary: ProtectedBoundary<S> | undefined, run: () => Promise<void>): Promise<void | undefined> {
  return dispatchBoundary(step, boundary, run);
}
