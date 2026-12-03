import { PendingBrowserCommit, type CommitBinding } from './browser-pending-commit.ts';
/** Synthetic hook only; absent in production. */
export interface ProtectedBoundary<S> {
  prepare(step: S): { binding: CommitBinding; expires: number } | undefined;
  decide(binding: Readonly<CommitBinding>): Promise<boolean>;
  current(): { binding: CommitBinding; now: number; policyAllows: boolean };
  commit(binding: Readonly<CommitBinding>): Promise<void>;
}
export async function dispatchBoundary<S, T>(step: S, boundary: ProtectedBoundary<S> | undefined, ordinary: () => Promise<T>): Promise<T | undefined> {
  if (!boundary) return ordinary();
  const prepared = boundary.prepare(step);
  if (!prepared) throw new Error('Unsupported or unknown protected action');
  const pending = new PendingBrowserCommit(prepared.binding, prepared.expires);
  const card = Object.freeze({ ...prepared.binding });
  let approved: boolean;
  try { approved = await boundary.decide(card); } catch (error) { pending.invalidate(); throw error; }
  if (!approved) { pending.invalidate(); throw new Error('Consent denied'); }
  const current = boundary.current();
  await pending.approve(current.binding, current.now, current.policyAllows, (binding) => boundary.commit(binding));
  return undefined;
}
