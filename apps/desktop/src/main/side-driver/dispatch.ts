import { dispatchBoundary, type ProtectedBoundary, type PolicyAuthority, type ConsentAuthority } from '../../runtime/browser/dispatch-boundary.ts';
/** The shared dispatch seam used by chat/global step execution. */
export function dispatchSideStep<S>(step: S, boundary: ProtectedBoundary<S> | undefined, authority: PolicyAuthority | undefined, consent: ConsentAuthority | undefined, signal: AbortSignal | undefined, now: () => number, run: () => Promise<void>): Promise<void | undefined> {
  return dispatchBoundary(step, boundary, authority, consent, signal, now, run);
}
