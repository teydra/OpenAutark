// Owns: the marks call and its placement, chat reach and items kept during fitting.

import type { RuntimeServices } from '../contracts.ts';
import type { RebuildItem } from '../engines/types.ts';
import type { LedgerItem, LedgerViewItem } from '../../shared/model/context-ledger.ts';
import { marksCall } from '../context/ledger/marks.ts';
import { oldChatLines, tokensOf, type LeanMark } from '../context/ledger/window.ts';

/**
 * The call naming every condensed or hidden item the ledger holds (none without marks). Every rebuild starts from the whole view,
 * where a hidden item leaves no trace but this. `since` (the first changed order, 0 without new marks) only names the call.
 */
export function marksItem(notice: Parameters<typeof marksCall>[0], since: number): RebuildItem | undefined {
  const call = marksCall(notice);
  return call && { itemId: `marks${since}`, kind: 't', role: 'tool', text: call.output, call: { name: call.tool, args: call.args, callId: `call_context_marks_${since}`, output: call.output } };
}

/**
 * The history with the marks call in front of the agent's closing words (its trailing text, reasoning or own chat
 * lines without a call), so the rebuilt history still ends at the agent's own answer – a clean turn boundary.
 */
export function withMarks(items: RebuildItem[], marks: RebuildItem | undefined): RebuildItem[] {
  if (!marks) return items;
  let at = items.length;
  while (at > 0 && items[at - 1].role === 'assistant' && !items[at - 1].call) at--;
  return [...items.slice(0, at), marks, ...items.slice(at)];
}

/** The view's chat lines past their reach (window.ts oldChatLines over ledger.lines – the others' lines and my own posted words), sized as the rebuilt history counts them. */
export function chatReach(ledger: NonNullable<RuntimeServices['ledger']>, agentId: string, thread: string, entries: readonly LedgerViewItem[], pinned: ReadonlySet<string>): LeanMark[] {
  let rows: LedgerItem[] = [];
  try { rows = ledger.lines?.(agentId, thread, { visibleOnly: true }) ?? ledger.items(agentId, thread, { kinds: ['message'] }); } catch { return []; }
  const shown = new Map(entries.map((entry) => [entry.itemId, entry]));
  return oldChatLines(rows, pinned).filter((mark) => shown.has(mark.itemId)).map((mark) => ({ ...mark, saves: tokensOf(shown.get(mark.itemId)!.text.length) }));
}

/**
 * What the fit leaves in place besides chat lines: the newest turn here (its run, not this one), the history's closing words (the
 * last item of the agent's own work – without them the lines before it would fall back to the delta) and what is pinned (what
 * the main AI brought back, its hand-over).
 */
export function keptByFit(
  ledger: NonNullable<RuntimeServices['ledger']>, agentId: string, conversationId: string, entries: readonly Pick<LedgerViewItem, 'itemId' | 'kind' | 'runId' | 'order'>[], runId: string,
): { newestRun?: string; pinned: Set<string> } {
  const own = [...entries].reverse().filter((entry) => entry.kind !== 'message');
  const newestRun = own.find((entry) => entry.runId && entry.runId !== runId)?.runId;
  let pinned = new Set<string>();
  const since = entries[0]?.order ?? 0;
  try {
    pinned = new Set(ledger.pinnedIds?.(agentId, conversationId, since)
      ?? ledger.items(agentId, conversationId, { since }).filter((item) => item.pinnedUntil !== undefined).map((item) => item.itemId));
  } catch { /* none known */ }
  if (own[0]) pinned.add(own[0].itemId);
  return { ...(newestRun ? { newestRun } : {}), pinned };
}
