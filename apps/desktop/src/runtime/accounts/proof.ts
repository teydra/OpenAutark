// Proof that a plan really answers. Google Antigravity opens a session and reads its quota for an account without a
// licence and refuses only the prompt, so the account check (service.ts) says "ok" and the first agent sent there would
// fail (seen 28.12.2026: "ok", and every prompt "You do not have a valid license of this product"). After a check that
// says ok, the plan gets the one tiny turn of accounts.try (try-turn.ts); a refusal switches it off with its reason and
// one to-do, like an agent's turn would (failure.ts). An answer holds for PROOF_MS and for that login: signing in again,
// another address or switching on asks anew. A turn that failed for another reason (no network, a used-up limit) proves
// nothing and is asked again after RETRY_MS. The AI card asks the same after a sign-in: whoever comes second joins the turn (tryShared).
// Owns: when such a turn is due, and its marks (kv 'account_proof').
// Never: the turn itself or what a failure means; the other ACP plans, where a prompt can cost a counted request and none
// was seen to pass its check without a licence.

import type { Bus } from '../bus.ts';
import type { Logger } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import type { Account, ProviderId } from '../../shared/model/providers.ts';
import { KvRepo } from '../store/kv.ts';
import { tryShared, type TryDeps } from './try-turn.ts';

const PROOF_NS = 'account_proof';
const HOUR_MS = 3_600_000;
export const PROOF_MS = 7 * 24 * HOUR_MS;
export const RETRY_MS = HOUR_MS;
const UNPROVEN: ReadonlySet<ProviderId> = new Set<ProviderId>(['antigravity']);

export interface ProofDeps extends TryDeps { bus: Pick<Bus, 'on'>; db: Db; log: Logger }

/** Until when the plan needs no further turn, for the login it was asked with. */
interface Mark { until: number; email?: string }

/** Watches the accounts from now on; returns the function that ends it. */
export function startProofs(deps: ProofDeps): () => void {
  const kv = new KvRepo(deps.db);
  const running = new Set<string>();
  let stopped = false;

  const due = (account: Account): boolean => {
    const mark = kv.get<Mark>(PROOF_NS, account.id);
    if (!mark || mark.until <= deps.clock.now()) return true;
    return Boolean(mark.email && account.email && mark.email !== account.email);
  };

  const prove = async (account: Account): Promise<void> => {
    running.add(account.id);
    try {
      const answer = await tryShared(deps, account.id);
      const now = deps.accounts.get(account.id);
      if (stopped || !now?.enabled || now.state === 'needs_login') return; // refused, signed out or switched off meanwhile: asked anew once it is back
      kv.set(PROOF_NS, account.id, { until: deps.clock.now() + (answer.ok ? PROOF_MS : RETRY_MS), email: now.email } satisfies Mark, deps.clock.now());
      if (!answer.ok) deps.log.info('plan not proven yet', { account: account.id, reason: answer.reason });
    } catch (error) {
      deps.log.warn('plan could not be tried', { account: account.id, error: String(error) });
    } finally { running.delete(account.id); }
  };

  const offs = [
    deps.bus.on('account.upserted', (account) => {
      if (stopped || !UNPROVEN.has(account.provider)) return;
      if (!account.enabled || account.state === 'needs_login') { kv.delete(PROOF_NS, account.id); return; }
      if (account.state === 'ok' && !running.has(account.id) && due(account)) void prove(account);
    }),
    deps.bus.on('account.removed', ({ id }) => { kv.delete(PROOF_NS, id); }),
  ];
  return () => { stopped = true; for (const off of offs) off(); };
}
