// Owns: stored ledger row types and conversion to a ledger item.

import type { FileObservation, LedgerItem, LedgerKind, LedgerState, MarkBy } from '../../../shared/model/context-ledger.ts';

export interface LedgerRow {
  agent_id: string;
  conversation_id: string;
  item_id: string;
  kind: LedgerKind;
  run_id: string | null;
  order: number;
  created_at: number;
  tokens: number;
  title: string;
  state: LedgerState;
  condensed: string | null;
  pinned_until: number | null;
  origin_engine: string | null;
  origin_model: string | null;
  ref: string | null;
  applied: LedgerState;
  marked_by: MarkBy | null;
  mark_reason: string | null;
  marked_at: number | null;
  bytes: number;
  pruned_at: number | null;
  /** B-049 F9: 1 when the row is a call made inside a code-mode script (read from its journal row, not stored). */
  nested?: number;
  file_observation?: string | null;
  pc?: string | null;
}

export type ReplayChange = Pick<LedgerRow, 'order' | 'tokens' | 'state' | 'applied' | 'condensed'>;

export type NewRow = Pick<LedgerRow, 'agent_id' | 'conversation_id' | 'kind' | 'run_id' | 'created_at' | 'tokens' | 'title' | 'origin_engine' | 'origin_model' | 'ref' | 'bytes'>;

/** The row as callers see it; a pin shows only while it holds (`turns`: the agent's turn count in the chat now). */
function observation(raw: string | null | undefined): FileObservation | undefined {
  if (!raw) return undefined;
  try { return JSON.parse(raw) as FileObservation; } catch { return undefined; }
}

export function toItem(row: LedgerRow, turns: number): LedgerItem {
  const pinned = row.pinned_until !== null && Number(row.pinned_until) >= turns;
  return {
    agentId: row.agent_id, conversationId: row.conversation_id, itemId: row.item_id, kind: row.kind,
    ...(row.run_id ? { runId: row.run_id } : {}),
    order: Number(row.order), createdAt: Number(row.created_at), tokens: Number(row.tokens), title: row.title, state: row.state,
    ...(row.condensed ? { condensed: row.condensed } : {}),
    ...(pinned ? { pinnedUntil: Number(row.pinned_until) } : {}),
    origin: { ...(row.origin_engine ? { engine: row.origin_engine } : {}), ...(row.origin_model ? { model: row.origin_model } : {}) },
    ...(row.ref ? { ref: row.ref } : {}),
    ...(row.pruned_at !== null ? { pruned: true } : {}),
    ...(row.marked_by ? { markedBy: row.marked_by } : {}),
    ...(row.mark_reason ? { markReason: row.mark_reason } : {}),
    ...(observation(row.file_observation) ? { fileObservation: observation(row.file_observation) } : {}),
    ...(Number(row.nested) ? { nested: true } : {}),
  };
}
