// Owns: visible ledger item fields, redaction and version metadata.

import type { LedgerItem } from '../../../shared/model/context-ledger.ts';
import type { LedgerVersionRow } from '../../contracts/ledger.ts';
import { toItem, type LedgerRow } from './ledger-row.ts';
import { type JournalReader, type messageAccess, neutralTitle, omission, omitted, unresolved } from './originals.ts';

export const versionRow = ({ itemId, kind, state, createdAt, nested, fileObservation }: LedgerItem): LedgerVersionRow => ({ itemId, kind, state, createdAt, nested, fileObservation });

/** A row as callers see it; title and condensed text redacted on the way out (a secret saved after the capture). */
export function projectItem(
  row: LedgerRow, turns: number, access: ReturnType<typeof messageAccess>, journal: JournalReader, redact: (text: string) => string,
): LedgerItem {
  const item = toItem(row, turns);
  if (typeof access === 'string') return {
    agentId: item.agentId, conversationId: item.conversationId, itemId: item.itemId,
    kind: item.kind, order: item.order, createdAt: item.createdAt, tokens: item.tokens,
    title: access, state: item.state, origin: {}, pruned: true,
    ...(item.pinnedUntil !== undefined ? { pinnedUntil: item.pinnedUntil } : {}),
    ...(item.markedBy ? { markedBy: item.markedBy } : {}),
  };
  const held = omission(journal, row);
  // record() needs a write receipt even when this row cannot be listed.
  // A visible marker, in contrast, carries no original token estimate.
  if (omitted(journal, row) || (held && !held.name)) return {
    agentId: item.agentId, conversationId: item.conversationId, itemId: item.itemId,
    kind: item.kind, order: item.order, createdAt: item.createdAt, state: item.state,
    tokens: held ? 0 : item.tokens, title: held?.text ?? '', origin: {}, ...(held?.reason === 'blocked' ? { pruned: true } : {}),
  };
  if (unresolved(journal, row)) {
    item.tokens = 0;
    delete item.pinnedUntil;
  }
  if (held) return { ...item, title: held.text, pruned: true, condensed: undefined, markReason: undefined };
  if (row.state === 'hidden' && row.pruned_at === null && row.ref?.startsWith('item:'))
    return { ...item, title: journal.get(row)?.name ?? '[Hidden item]', condensed: undefined, markReason: undefined };
  item.title = neutralTitle(access) ?? redact(item.title);
  if (item.condensed) item.condensed = redact(item.condensed);
  return item;
}
