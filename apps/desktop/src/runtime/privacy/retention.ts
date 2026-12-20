// Retention: how long derived data is kept, applied in bounded passes.
//  - traceDays: tool traces (run_items, the agents' logs) of runs that ended longer ago are deleted; a run's summary,
//    cost and status stay, and so does every item whose external effect is still pending or unknown. Default 90 days
//    (R9, 20.12.2026 – "warum wurde der Verlauf denn nie gekürzt?"); 0 keeps the whole history on the person's word.
//  - the old context ledger (context_items, written before the harness took an agent's context from messages and the
//    run journal, 8a6c8f001): nothing reads it any more, so each pass deletes a batch of its rows until it is empty.
// A pass runs after the settings change (B-044: lifecycle.retention is a key without UI) and at most
// once a day on a finished run (event-driven – no timer; an idle PC has nothing new to expire).
// Owns: the passes and the last-pass mark (kv 'privacy'/'purged'). Never: deletes chat messages,
// memory notes, open effects, or a trace when traceDays is 0.

import type { Db } from '../db/database.ts';
import type { Logger } from '../contracts.ts';
import { KvRepo } from '../store/kv.ts';
import type { RetentionResult, RetentionSettings } from '../../shared/model/lifecycle.ts';
import { DAY_MS } from '../knowledge/age.ts';

const NS = 'privacy';
const PURGED_KEY = 'purged';
/** Rows per pass (a long-kept database catches up over a few passes instead of one long stall). */
const RUN_BATCH = 2000;
const LEDGER_BATCH = 20_000;

export interface RetentionDeps {
  db: Db;
  log?: Logger;
}

export function lastPurge(db: Db): number | undefined {
  const at = new KvRepo(db).get<number>(NS, PURGED_KEY);
  return typeof at === 'number' ? at : undefined;
}

/** True while the old context ledger still holds rows. */
function ledgerLeft(db: Db): boolean {
  return Boolean(db.get('SELECT 1 AS ok FROM context_items LIMIT 1'));
}

/** One retention pass; `now` from the caller's clock. */
export function applyRetention(deps: RetentionDeps, settings: RetentionSettings, now: number): RetentionResult {
  const { db } = deps;
  let traces = 0;
  if (settings.traceDays > 0) {
    const cutoff = now - settings.traceDays * DAY_MS;
    const runs = db.all<{ id: string }>(
      `SELECT r.id FROM runs r WHERE r.ended_at IS NOT NULL AND r.ended_at < ? AND r.status NOT IN ('running', 'queued')
          AND EXISTS (SELECT 1 FROM run_items i WHERE i.run_id = r.id AND coalesce(i.effect_status, 'none') NOT IN ('pending', 'unknown'))
        ORDER BY r.ended_at LIMIT ?`, [cutoff, RUN_BATCH]).map((row) => row.id);
    for (let start = 0; start < runs.length; start += 200) {
      const chunk = runs.slice(start, start + 200);
      traces += db.run(`DELETE FROM run_items WHERE run_id IN (${chunk.map(() => '?').join(', ')}) AND coalesce(effect_status, 'none') NOT IN ('pending', 'unknown')`, chunk).changes;
    }
  }
  const ledger = ledgerLeft(db) ? db.run('DELETE FROM context_items WHERE rowid IN (SELECT rowid FROM context_items LIMIT ?)', [LEDGER_BATCH]).changes : 0;
  new KvRepo(db).set(NS, PURGED_KEY, now, now);
  if (traces || ledger) deps.log?.info('retention pass', { traces, ledger });
  return { traces, episodes: 0, ledger, at: now };
}

/** True when a daily pass is due (something to apply and the last pass is a day old). */
export function passDue(db: Db, settings: RetentionSettings, now: number): boolean {
  if (!(settings.traceDays > 0) && !ledgerLeft(db)) return false;
  const last = lastPurge(db);
  return last === undefined || now - last >= DAY_MS || last > now;
}
