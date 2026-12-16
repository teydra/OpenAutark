// Repository for the cost columns of `runs` (PR9, migration 24): `cost_basis` and `notional_usd`.
// Owns: their SQL and row mapping. Never: the other run columns (store/runs.ts) or the pricing
// rules (models/pricing.ts).

import type { Db } from '../db/database.ts';
import type { CostBasis, Run } from '../../shared/model/runs.ts';
import type { Spent } from '../../shared/model/tasks.ts';
import { compact, nul, opt, optNumber } from './rows.ts';

export type RunCostFields = Pick<Run, 'costBasis' | 'notionalUsd'>;

export class RunCostRepo {
  private readonly db: Db;
  constructor(db: Db) { this.db = db; }

  /** Sets both columns of an existing run (an unknown run id changes nothing). */
  save(runId: string, cost: { basis: CostBasis; notionalUsd?: number }): void {
    this.db.run('UPDATE runs SET cost_basis = ?, notional_usd = ? WHERE id = ?', [cost.basis, nul(cost.notionalUsd), runId]);
  }

  get(runId: string): RunCostFields | undefined {
    const row = this.db.get<{ cost_basis: string | null; notional_usd: number | null }>('SELECT cost_basis, notional_usd FROM runs WHERE id = ?', [runId]);
    return row ? compact({ costBasis: opt<CostBasis>(row.cost_basis), notionalUsd: optNumber(row.notional_usd) }) : undefined;
  }

  /** Used so far per task: its own turns plus its split parts' turns (a split group's task); tasks with nothing priced are absent. */
  taskSpent(taskIds: string[]): Map<string, Spent> {
    const spent = new Map<string, Spent>();
    if (!taskIds.length) return spent;
    const marks = taskIds.map(() => '?').join(',');
    const rows = this.db.all<{ task: string; usd: number; charged: number; unpriced: number | null }>(
      `SELECT task, SUM(usd) AS usd, SUM(charged) AS charged, MAX(unpriced) AS unpriced FROM (
         SELECT task_id AS task, COALESCE(cost_usd, 0) + COALESCE(notional_usd, 0) AS usd, COALESCE(cost_usd, 0) AS charged, cost_basis = 'unpriced' AS unpriced
           FROM runs WHERE task_id IN (${marks}) AND split_id IS NULL
         UNION ALL
         SELECT g.task_id, COALESCE(r.cost_usd, 0) + COALESCE(r.notional_usd, 0), COALESCE(r.cost_usd, 0), r.cost_basis = 'unpriced'
           FROM runs r JOIN splits s ON s.id = r.split_id JOIN split_groups g ON g.id = s.group_id WHERE g.task_id IN (${marks})
       ) GROUP BY task`, [...taskIds, ...taskIds]);
    for (const row of rows) if (row.usd > 0) spent.set(row.task, { usd: row.usd, charged: row.charged, ...(row.unpriced ? { unpriced: true } : {}) });
    return spent;
  }
}
