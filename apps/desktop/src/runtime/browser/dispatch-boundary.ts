// Owns: synthetic typed dispatch and policy checks. Never: production routing.
import { decide } from '../security/policy.ts';
import { effective, type SecuritySettings } from '../../shared/model/security-settings.ts';
import { PendingBrowserCommit, type CommitBinding } from '../../shared/model/browser-pending-commit.ts';
/** Synthetic hook only; absent in production. */
export interface ProtectedBoundary<S> {
  prepare(step: S): { binding: CommitBinding; expires: number } | undefined;
  policy(): SecuritySettings;
  decide(binding: Readonly<CommitBinding>): Promise<boolean>;
  current(): { binding: CommitBinding; now: number };
  commit(binding: Readonly<CommitBinding>): Promise<void>;
}
export async function dispatchBoundary<S, T>(step: S, boundary: ProtectedBoundary<S> | undefined, ordinary: () => Promise<T>): Promise<T | undefined> {
  if (!boundary) return ordinary();
  const prepared = boundary.prepare(step);
  if (!prepared) throw new Error('Unsupported or unknown protected action');
  const kind = prepared.binding.kind;
  if (kind !== 'message' && kind !== 'publish' && kind !== 'money') throw new Error('Unknown protected action');
  const verdict = () => decide(effective(boundary.policy()), { data: '', workspace: '', resources: '', temp: [] }, { agentId: prepared.binding.agent, capability: kind }).verdict;
  const initial = verdict();
  if (initial === 'closed') throw new Error('Policy closed');
  const pending = new PendingBrowserCommit(prepared.binding, prepared.expires);
  const card = Object.freeze({ ...prepared.binding });
  let approved: boolean;
  try { approved = initial === 'open' || await boundary.decide(card); } catch (error) { pending.invalidate(); throw error; }
  if (!approved) { pending.invalidate(); throw new Error('Consent denied'); }
  const current = boundary.current();
  await pending.approve(current.binding, current.now, verdict() === initial, (binding) => boundary.commit(binding));
  return undefined;
}
