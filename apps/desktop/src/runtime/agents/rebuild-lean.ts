// Runde "Halb" 21.11.2026 – what the lean view of a native rebuild (agents/rebuild.ts) keeps whole (leanKeep: the thread's
// newest KEEP_STEPS tool steps and the newest runs' reasoning, open work included). Owner 29.11.2026: no trim of a warm session
// any more – the agent folds its own context (context/ledger/fold.ts).
// Owns: leanKeep. Never: writes marks or starts a session (rebuild.ts does).

import type { LedgerViewItem } from '../../shared/model/context-ledger.ts';
import { KEEP_STEPS } from './compaction-policy.ts';
import type { LeanKeep } from '../context/ledger/window.ts';

/**
 * What the lean history keeps whole: the tool and file items from the thread's KEEP_STEPS-th newest tool step on – what the
 * next steps build on, whatever run or task they belong to –, the reasoning of this run and of the newest run here (as the fit
 * finds it), and the fit's pins (the closing words, what the main AI brought back).
 */
export function leanKeep(entries: readonly Pick<LedgerViewItem, 'itemId' | 'kind' | 'nested'>[], fit: { newestRun?: string; pinned: Set<string> }, runId: string): Required<LeanKeep> {
  const recent = new Set<string>();
  let steps = 0;
  for (let at = entries.length - 1; at >= 0 && steps < KEEP_STEPS; at--) {
    const entry = entries[at];
    if (entry.nested || (entry.kind !== 'tool' && entry.kind !== 'file')) continue;
    recent.add(entry.itemId);
    if (entry.kind === 'tool') steps++;
  }
  return { runs: new Set([runId, ...(fit.newestRun ? [fit.newestRun] : [])]), pinned: fit.pinned, recent };
}
