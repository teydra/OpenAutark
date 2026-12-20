// A run's cost as the person reads it (PR9) – for run lists on the desktop and the phone:
// a real charge "$0.012" (an estimate from list prices "≈ $0.012"), a plan turn
// "$0.40 · plan, no charge" (its notional list-price cost), a paid turn without a known price
// "unpriced" (after what is known of it: "≈ $3.00 · partly unpriced"), nothing for local models. Runs from before PR9 (no basis) show their cost as stored.
// 16.12.2026: a task's or split group's used so far (spentText) – the task's facts, the agent's task text, split results, tasks.list with an id (spend.used before 19.12.2026).
// Owns: the wording. Never: prices anything (runtime/models/pricing.ts does).

import type { Run } from '../model/runs.ts';
import type { Spent } from '../model/tasks.ts';

const usd = (value: number) => `$${value.toFixed(value < 1 ? 3 : 2)}`;

/** Used so far: "$4.20 used · plan, no charge", "$4.20 used · $0.30 charged", "$4.20 used" (all of it charged); turns without a price add "plus unpriced turns". */
export function spentText(spent: Spent): string {
  const extra = spent.charged <= 0 ? ' · plan, no charge' : spent.charged < spent.usd - 0.005 ? ` · ${usd(spent.charged)} charged` : '';
  return `${usd(spent.usd)} used${extra}${spent.unpriced ? ' · plus unpriced turns' : ''}`;
}

export function runCostText(run: Pick<Run, 'costUsd' | 'costBasis' | 'notionalUsd'>): string {
  switch (run.costBasis) {
    case 'plan': return run.notionalUsd ? `${usd(run.notionalUsd)} · plan, no charge` : 'plan, no charge';
    case 'unpriced': {
      // what is known stays beside it; "≈": the combined basis cannot tell a provider's charge from an estimate
      const known = run.costUsd ? `≈ ${usd(run.costUsd)}` : run.notionalUsd ? `${usd(run.notionalUsd)} · plan, no charge` : '';
      return known ? `${known} · partly unpriced` : 'unpriced';
    }
    case 'free': return '';
    case 'list-price':
    case 'prior-price': return run.costUsd ? `≈ ${usd(run.costUsd)}` : '';
    default: return run.costUsd ? usd(run.costUsd) : '';
  }
}
