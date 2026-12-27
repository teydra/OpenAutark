// How far into a chat an agent's model calls have come (CEO 25.12.2026, 26.1.15: "once it is in an AI call, show the two
// ticks"): the source of the bold ticks while a turn still runs. The agent's read cursor (members.read_seq) cannot say it: it
// moves only when a turn ends done, because it also decides what a failed or stopped turn is given again. A turn of an hour
// therefore left every line of the person unread for an hour, the one that woke it as well as those given on the way.
// Marked when the model answers the input (agents/turn-attempt.ts: the first word, thought, step or usage) and when a model
// request has a line given on the way (agents/dispatch-steer.ts push): Claude and the HTTP engines say so themselves, Codex
// shows it by the first answer after it repeated the line (engines/codex/steered.ts); an engine that never shows it leaves the
// line to the end of the turn. It only rises: a line that was in a call was in one, also when that turn failed later or went
// on in a new session.
// For an agent that runs on another PC the mark is what that PC answered (devices/sync/had-ask.ts), in this PC's numbers.
// Kept in kv 'chat.had' as ["<chat>","<agent>"] → seq of this PC's store. Both ids are quoted so numbers/restamp.ts
// moves the mark with them, even when two PCs swap numbers.
// Owns: that mark. Never: what an agent is given next (read_seq), nor a tick (ui/chat/receipts.ts).

import '../../shared/api/methods-receipts.ts'; // the 'sync.seen' event (module augmentation)
import type { RuntimeServices } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { KvRepo } from '../store/kv.ts';

const HAD_NS = 'chat.had';
const keyOf = (conversationId: string, agentId: string) => JSON.stringify([conversationId, agentId]);

/** The highest seq of the chat an answered model call of the agent held; 0: none known. */
export function hadLine(db: Db, conversationId: string, agentId: string): number {
  return new KvRepo(db).get<number>(HAD_NS, keyOf(conversationId, agentId)) ?? 0;
}

/** An agent's calls came further in a chat, by a mark or by its cursor (chat/service.ts): the open windows and the phones read
 *  their ticks again (sync.receipts – a phone gets no agent's cursor in a chat's summary), and the linked PCs hear it (devices/sync/notices.ts). */
export function tellHad(bus: RuntimeServices['bus'], conversationId: string, agentId: string): void {
  bus.emit('sync.seen', {});
  bus.emit('chat.had', { conversationId, agentId });
}

/** A model call of the agent had the chat up to `seq`; when that is news, the windows read their ticks again. A tick never stops a turn: a failure is only logged. */
export function markHad(s: Pick<RuntimeServices, 'db' | 'bus' | 'clock' | 'log'>, conversationId: string, agentId: string, seq: number): void {
  try {
    if (seq <= hadLine(s.db, conversationId, agentId)) return;
    new KvRepo(s.db).set(HAD_NS, keyOf(conversationId, agentId), seq, s.clock.now());
    tellHad(s.bus, conversationId, agentId);
  } catch (error) {
    s.log?.warn('read mark not kept', { conversationId, agentId, error: String(error) });
  }
}

/** The chat is deleted: its marks go with it. */
export function forgetHad(db: Db, conversationId: string): void {
  new KvRepo(db).deletePrefix(HAD_NS, `[${JSON.stringify(conversationId)},`);
}
