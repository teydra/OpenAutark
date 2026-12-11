// 3.4.63: runOn – one tool-less turn on a route its caller chose (media.listen's listener.ts, models.ask): only `system`
// and `input` go out, through engine-runner.ts runOnce, with the pay-per-use refusal before dispatch and one error shape.
// #570 review: `exact` – the engine is asked for exactly this model (EngineTurnInput.exactModel; ACP confirms it and sends
// nothing otherwise, the others send the exact id) and there is no failover here; a failure says whether the provider billed
// it, with its usage – true when it reported some (reportedUsage, the one rule; it wins), else false when the engine marks
// it not sent (error details.sent: false), else 'unknown'.
// Owns: that turn and its error details. Never: routing (the caller chose the route), booking a cost (the caller does).

import { WorkforceError } from '../../shared/errors.ts';
import { accountCharge } from '../../shared/model/charge.ts';
import type { Account, EngineId, RouteDecision } from '../../shared/model/providers.ts';
import type { AccountService } from '../contracts.ts';
import type { EngineTurnResult, TurnInputItem } from '../engines/types.ts';
import { paidOffError } from '../accounts/paid-lock.ts';
import { callSignal, runOnce, type EngineRunnerDeps } from './engine-runner.ts';

/**
 * #570: the one rule for "the provider reported usage": tokens, or a price above 0. The HTTP engines return a 0-token record
 * when a provider said nothing (engines/http/base.ts TurnUsage.result), so that is unknown, not free. runOn applies it once;
 * everything downstream (models.ask's booking, a failure's `billed`) reads only the usage it lets through.
 */
export function reportedUsage(usage: EngineTurnResult['usage']): EngineTurnResult['usage'] {
  return usage && (usage.inputTokens + usage.outputTokens > 0 || (usage.costUsd ?? 0) > 0) ? usage : undefined;
}

/** What one tool-less turn on a chosen route answered (runOn). */
export interface RanOn {
  text: string;
  modelId: string;
  account: Account;
  /** The turn ran on a pay-per-use account (shared/model/charge.ts accountCharge). */
  paid: boolean;
  /** Only what the provider reported (reportedUsage); none: unknown. */
  usage?: EngineTurnResult['usage'];
  /** The provider's own price of the turn (OpenRouter), when it reported one. */
  costUsd?: number;
}

/**
 * 3.4.63: one tool-less turn on a route its caller chose (media.listen's listener.ts, models.ask) – nothing but `system` and
 * `input` goes out. A pay-per-use account is refused before anything is sent unless `allowPaid` (the cost lock's words,
 * `only` says what would cost); runOnce checks the lock once more right before the turn; `exact`: only this model, never
 * another (no failover here). Fails with a user-safe WorkforceError whose details hold { modelId, paid, billed, usage?,
 * costUsd? } – billed: true when the provider reported usage (reportedUsage – it wins over everything else), false when
 * it reported none and the engine marks the turn not sent (details.sent: false), 'unknown' otherwise (never counted as 0).
 */
export async function runOn(deps: Pick<EngineRunnerDeps, 'engines' | 'paths' | 'clock' | 'catalog' | 'timeoutMs'> & Partial<Pick<EngineRunnerDeps, 'settings'>> & { accounts: Pick<AccountService, 'get'> & Partial<Pick<AccountService, 'list'>> },
  route: Pick<RouteDecision, 'accountId' | 'modelId' | 'engine' | 'effort'>,
  turn: { system: string; input: TurnInputItem[]; allowPaid: boolean; purpose: string; only: string; failed: string; engine?: EngineId; signal?: AbortSignal; exact?: true }): Promise<RanOn> {
  const account = deps.accounts.get(route.accountId);
  const model = deps.catalog.get(route.modelId);
  if (!account || !model) throw new WorkforceError('unavailable', `${model?.name ?? route.modelId} has no usable account right now.`);
  const paid = accountCharge(account) === 'paid';
  if (paid && !turn.allowPaid) {
    const refused = paidOffError(turn.only, { purpose: turn.purpose, cause: 'pay_per_use', accountId: account.id });
    throw new WorkforceError(refused.code, refused.message, { details: { ...refused.details, modelId: model.id, paid: false, billed: false } });
  }
  const result = await runOnce(deps, turn.engine ?? route.engine, { account, model: model.model, effort: route.effort }, {
    system: turn.system, input: turn.input, signal: callSignal(deps, turn.signal), ...(turn.exact ? { exact: turn.exact } : {}),
  });
  const usage = reportedUsage(result.usage);
  const costUsd = usage?.costUsd;
  if (result.stop !== 'done') {
    const billed = usage ? true : result.error?.details?.sent === false ? false : 'unknown';
    const code = result.stop === 'interrupted' ? 'cancelled' : result.error?.code ?? 'internal';
    throw new WorkforceError(code, result.error?.message ?? turn.failed, {
      retryAfterMs: result.error?.retryAfterMs, details: { ...result.error?.details, modelId: model.id, paid, billed, ...(usage ? { usage } : {}), ...(costUsd !== undefined ? { costUsd } : {}) },
    });
  }
  return { text: result.text, modelId: model.id, account, paid, ...(usage ? { usage } : {}), ...(costUsd !== undefined ? { costUsd } : {}) };
}
