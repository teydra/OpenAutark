// The cost of one finished turn (PR9): only real charges reach the agent's budget.
// Each attempt of a turn (more than one after a session renewal or a failover) is priced as it ends (turn.ts), on the account
// and model it ran on, so neither a later attempt nor a later account switch changes its price (models/pricing.ts with the
// shipped priors' curated prices and the daily list's prices on the catalog's models; the cached and the written input an
// attempt reported at their own prices); the paid amount is booked as the agent's 'tokens' spend, the cost basis and a
// plan's notional list-price cost are stored on the run (store/run-cost.ts).
// B-089 (11.11.2026: what a run costs, written down): runTokens gives the finish the run's cached input and model calls;
// package C (17.11.2026) its cache writes too. An engine that reports a session's running total (Claude Code) gets the
// turn's own cost from turnOwnCost (agents/attempt-cost.ts ownCost applies it).
// Owns: the price lookups, the turn's own share of a running total and the booking.
// Never: books a plan's or a local model's cost, invents a price, or fails the turn (a lookup or
// write that fails is logged).

import type { RuntimeServices } from '../contracts.ts';
import { priorFor } from '../models/catalog-merge.ts';
import { Priors } from '../models/priors.ts';
import { attemptCost, combineCosts, type AttemptCost, type RunCost, type TokenUsage } from '../models/pricing.ts';
import { cachedInput } from '../engines/shared.ts';
import { RunCostRepo } from '../store/run-cost.ts';
import type { ModelInfo } from '../../shared/model/providers.ts';
import type { AttemptResult, RoutedTurn } from './turn-types.ts';

export interface TurnCost {
  /** The whole run: the real charge (`costUsd`), the basis and the notional plan cost. */
  run: RunCost;
  /** The final attempt alone (its model's outcome statistics). */
  last: AttemptCost;
}

/** One attempt's price on the account and model it ran on; a lookup that throws prices it without list prices. */
export function priceAttempt(services: RuntimeServices, turn: Pick<RoutedTurn, 'account' | 'route'>, usage: TokenUsage, runId: string): AttemptCost {
  try {
    const priors = Priors.shipped(services.paths?.resources, (error) => services.log.warn('model priors not loaded for pricing', { error: String(error) }));
    const { modelId } = turn.route;
    let model: ModelInfo | undefined;
    try { model = services.catalog.get(modelId); } catch { model = undefined; }
    return attemptCost({ account: turn.account, usage, model, prior: priorFor(priors, model?.model ?? modelId.slice(modelId.indexOf(':') + 1), modelId) });
  } catch (error) {
    services.log.warn('pricing the turn failed', { runId, error: String(error) });
    return attemptCost({ account: turn.account, usage });
  }
}

/** The run's cost: the earlier attempts' prices (mergeAttempts) and the final one's, combined once. */
export function priceTurn(services: RuntimeServices, turn: Pick<RoutedTurn, 'account' | 'route'>, attempt: Pick<AttemptResult, 'usage' | 'cost' | 'earlier'>, runId: string): TurnCost {
  const last = attempt.cost ?? priceAttempt(services, turn, attempt.usage, runId);
  return { run: combineCosts([...(attempt.earlier ?? []), last]), last };
}

/**
 * B-089: the run's cached input (a part of its inputTokens, over its attempts – cachedInput of the merged usage) and its
 * model calls, each only where the engine reported it. After a failover the count stays out (mergeAttempts keeps only the
 * final attempt's) – a part is no count.
 */
export function runTokens(attempt: Pick<AttemptResult, 'usage' | 'lastUsage' | 'modelCalls'>): { cachedTokens?: number; cacheWriteTokens?: number; modelCalls?: number } {
  const { usage } = attempt;
  const cached = usage.cachedInputTokens !== undefined || usage.cacheReadTokens !== undefined;
  return {
    ...(cached ? { cachedTokens: cachedInput(usage) } : {}),
    ...(usage.cacheWriteTokens !== undefined ? { cacheWriteTokens: usage.cacheWriteTokens } : {}), // package C
    ...(attempt.modelCalls !== undefined && !attempt.lastUsage ? { modelCalls: attempt.modelCalls } : {}),
  };
}

/**
 * Package C: a turn's own cost from the running total its engine reported for the session and the total kept from the
 * session's turn before (none: a new count; a total below the kept one: the engine started counting anew).
 */
export function turnOwnCost(total: number, kept: number | undefined): number {
  return kept !== undefined && total >= kept ? Math.round((total - kept) * 1e6) / 1e6 : total;
}

/** Stores the basis and notional cost on the run (before runs.finish, so its event can carry them). */
export function saveRunCost(services: RuntimeServices, runId: string, cost: RunCost): void {
  try { new RunCostRepo(services.db).save(runId, { basis: cost.basis, notionalUsd: cost.notionalUsd }); } catch (error) {
    services.log.warn('storing the run cost failed', { runId, error: String(error) });
  }
}

/** Books the real charge as the agent's model usage (nothing for plans, local models or 0). */
export function bookTurnCost(services: RuntimeServices, agentId: string, runId: string, cost: RunCost): void {
  if (!cost.costUsd || cost.costUsd <= 0) return;
  try { services.spend.record({ agentId, amount: cost.costUsd, currency: 'USD', kind: 'tokens', ref: runId }); } catch (error) {
    services.log.warn('recordSpend failed', { error: String(error) });
  }
}
