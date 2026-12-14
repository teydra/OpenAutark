// Owns: deny-only restore responses. Never: reads stored items or grants restore access.
// Standalone ledger builds have no restore authorization. Preserve the unbound
// response using request ids alone, before any lookup, fetch or pin.
import { normalizeItemId } from '../../../shared/model/context-ledger.ts';
import type { ToolContext } from '../../tools/types.ts';

export const MAX_RESTORE_IDS = 20;
type Input = { ids: readonly string[]; keep?: boolean };

export async function restoreFetched(ctx: ToolContext, input: Input): Promise<string> {
  return restoreItems(ctx, input);
}

export function restoreItems(ctx: ToolContext, input: Input): string {
  if (!ctx.services.ledger) return 'There is no condensed context to restore right now.';
  const seen = new Set<string>();
  const unknown: string[] = [];
  for (const raw of input.ids) {
    const id = normalizeItemId(raw);
    if (id && seen.has(id)) continue;
    if (id) seen.add(id);
    unknown.push(raw);
  }
  return unknown.length ? `Nothing restored.\nNo such item in my context: ${unknown.join(', ')}.` : 'Nothing restored.';
}
