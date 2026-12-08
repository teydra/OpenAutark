// Mid-turn receipts use the run journal, not message metadata or a second queue.
// An arrival identifies which running turn a line was offered to; the existing
// steered note is the delivery proof. No message bodies are kept here.
// Owns: the arrival marker and lookup of delivery evidence. Never decides who a line reaches.
import type { Message } from '../../shared/model/chat.ts';
import { midTurnState, type MidTurnState } from '../../shared/model/mid-turn.ts';
import type { RunItem } from '../../shared/model/runs.ts';
import type { RuntimeServices } from '../contracts.ts';

export const MID_TURN_ARRIVAL = 'mid-turn arrival';
const key = (messageId: string, agentId: string) => `mid-turn:${messageId}:${agentId}`;

export function noteMidTurn(s: RuntimeServices, run: { runId: string; agentId: string }, message: Message): string | undefined {
  if (message.authorKind !== 'human' || message.kind !== 'text' || message.state !== 'final') return undefined;
  try {
    return s.runs.item(run.runId, {
      kind: 'note', name: MID_TURN_ARRIVAL, idemKey: key(message.id, run.agentId),
      data: { conversationId: message.conversationId }, effectStatus: 'none',
    })?.id;
  } catch { return undefined; } // the journal must not prevent delivery
}

export function settleMidTurn(s: RuntimeServices, arrival: string, evidence: 'held' | 'initial'): void {
  try { s.runs.updateItem(arrival, { data: { [evidence]: true } }); } catch { /* best effort */ }
}

interface Arrival { runId: string; held: number | null; initial: number | null }

export function midTurnReceipts(s: RuntimeServices, conversationId: string, lines: Message[]): Record<string, MidTurnState> {
  const members = s.chats.members(conversationId).filter((member) => member.kind === 'agent');
  const journal = new Map<string, RunItem[]>();
  const result: Record<string, MidTurnState> = Object.create(null);
  for (const line of lines) {
    for (const member of members) {
      // The idempotency key has a unique index. Do not scan historical runs to
      // decide if an ordinary message happened to arrive during one.
      const arrival = s.db.get<Arrival>(`SELECT run_id AS runId, json_extract(data, '$.held') AS held,
        json_extract(data, '$.initial') AS initial FROM run_items WHERE idem_key = ?`, [key(line.id, member.memberId)]);
      if (!arrival) continue;
      const run = s.runs.get(arrival.runId);
      if (!run) continue;
      let items = journal.get(run.id);
      if (!items) journal.set(run.id, items = s.runs.items(run.id));
      const folds = items.filter(({ data }) => {
        const fold = data.steered as { conversationId?: string; fromSeq?: number; upToSeq?: number } | undefined;
        return fold && (fold.conversationId ?? run.conversationId) === conversationId
          && typeof fold.fromSeq === 'number' && typeof fold.upToSeq === 'number' && line.seq > fold.fromSeq && line.seq <= fold.upToSeq;
      });
      const state = midTurnState({
        running: run.status === 'running',
        held: Boolean(arrival.held),
        taken: folds.some(({ data }) => data.steerTaken === true)
          || (run.status === 'done' && (Boolean(arrival.initial) || (run.engine !== 'claude' && folds.length > 0))),
      });
      // A fallback line is no longer up next once a later turn's normal read cursor covers it.
      if (state === 'next' && member.readSeq >= line.seq) continue;
      if (state === 'taken' || !result[line.id] || result[line.id] === 'next') result[line.id] = state;
      if (state === 'taken') break;
    }
  }
  return result;
}
