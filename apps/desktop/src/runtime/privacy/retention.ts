// The old context ledger (context_items, written before the harness took an agent's context from messages and the run
// journal, 8a6c8f001) goes: nothing reads it any more, so each pass deletes a batch of its rows until it is empty.
// A pass runs at most once a day on a finished run (event-driven – no timer; an idle PC has nothing new to expire).
// Owns: the passes and the last-pass mark (kv 'privacy'/'purged'). Never: the traces of runs (traces.ts), chat messages
// or memory notes.

import type { Db } from '../db/database.ts';
import type { Logger } from '../contracts.ts';
import { KvRepo } from '../store/kv.ts';
import type { RetentionResult } from '../../shared/model/lifecycle.ts';
import { DAY_MS } from '../knowledge/age.ts';

const NS = 'privacy';
const PURGED_KEY = 'purged';
/** Rows per pass (a long-kept database catches up over a few passes instead of one long stall). */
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
export function applyRetention(deps: RetentionDeps, now: number): RetentionResult {
  const { db } = deps;
  const ledger = ledgerLeft(db) ? db.run('DELETE FROM context_items WHERE rowid IN (SELECT rowid FROM context_items LIMIT ?)', [LEDGER_BATCH]).changes : 0;
  new KvRepo(db).set(NS, PURGED_KEY, now, now);
  if (ledger) deps.log?.info('retention pass', { ledger });
  return { ledger, at: now };
}

/** True when a daily pass is due (something to apply and the last pass is a day old). */
export function passDue(db: Db, now: number): boolean {
  if (!ledgerLeft(db)) return false;
  const last = lastPurge(db);
  return last === undefined || now - last >= DAY_MS || last > now;
}
