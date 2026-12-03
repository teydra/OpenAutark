// Owns: synthetic typed dispatch and policy checks. Never: production routing.
import { decide } from '../security/policy.ts';
import { effective, type SecuritySettings } from '../../shared/model/security-settings.ts';
import { PendingBrowserCommit, type CommitBinding } from '../../shared/model/browser-pending-commit.ts';
/** Synthetic hook only; absent in production. */
export interface ProtectedBoundary<S> {
  prepare(step: S): { binding: CommitBinding } | undefined;
  current(): { binding: CommitBinding };
  commit(binding: Readonly<CommitBinding>): Promise<void>;
}
/** Supplied by trusted driver ownership, never by the action adapter or agent input.
 * Revision must change on every policy mutation, including a change back. */
export interface PolicyAuthority { snapshot(): { settings: SecuritySettings; revision: string | number } | undefined }
export interface ConsentAuthority { request(binding: Readonly<CommitBinding>, expiresAt: number, signal?: AbortSignal): Promise<boolean> }
export async function dispatchBoundary<S, T>(step: S, boundary: ProtectedBoundary<S> | undefined, authority: PolicyAuthority | undefined, consent: ConsentAuthority | undefined, signal: AbortSignal | undefined, now: () => number, ordinary: () => Promise<T>): Promise<T | undefined> {
  if (!boundary) return ordinary();
  if (!authority) throw new Error('Missing policy authority');
  const initialPolicy = authority.snapshot();
  if (!initialPolicy || (typeof initialPolicy.revision !== 'string' && typeof initialPolicy.revision !== 'number') || initialPolicy.revision === '' || (typeof initialPolicy.revision === 'number' && !Number.isFinite(initialPolicy.revision))) throw new Error('Missing policy revision');
  const prepared = boundary.prepare(step);
  if (!prepared) throw new Error('Unsupported or unknown protected action');
  const kind = prepared.binding.kind;
  if (kind !== 'message' && kind !== 'publish' && kind !== 'money') throw new Error('Unknown protected action');
  const verdict = (settings: SecuritySettings) => decide(effective(settings), { data: '', workspace: '', resources: '', temp: [] }, { agentId: prepared.binding.agent, capability: kind }).verdict;
  const initial = verdict(initialPolicy.settings);
  if (initial === 'closed') throw new Error('Policy closed');
  const expires = now() + 120_000;
  const pending = new PendingBrowserCommit(prepared.binding, expires);
  const card = Object.freeze({ ...prepared.binding });
  let approved: boolean;
  try { approved = initial === 'open' || (!!consent && await consent.request(card, expires, signal)); } catch (error) { pending.invalidate(); throw error; }
  if (!approved) { pending.invalidate(); throw new Error('Consent denied'); }
  if (signal?.aborted) { pending.invalidate(); throw new Error('Consent aborted'); }
  const current = boundary.current();
  const latest = authority.snapshot();
  await pending.approve(current.binding, now(), !!latest && latest.revision === initialPolicy.revision && verdict(latest.settings) === initial, (binding) => boundary.commit(binding));
  return undefined;
}
