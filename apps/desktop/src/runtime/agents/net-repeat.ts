// Doppelnachrichten (BEFUND-RUNTIME-JAN §2, 17.11.2026): the safety net (turn-finish.ts) posts an unaddressed final text
// into the chat of the person who woke the turn. It did so also when the same run had already answered there – by
// `wf send` (messages.send with the run's id, rpc/handlers/messages.ts) or a tool – so the person read the answer twice
// (35 times between 13. and 17.11.; the owner, 17.11.: „Dieselbe Nachricht schicke ich nie zweimal“).
// The rule, per chat (an answer only into another chat leaves the person's chat without one, so the net still answers):
// the final text stays in the run log when this run already has a landed, not quiet message there after the person's newest line.
// Quiet means asked quiet (meta.level): a task's room stores a normal line silent too, and that line is an answer (Felix, #502).
// 09.12.2026 (task 3.4.46): one rule, read from the message store – the old overlap/work heuristic let a report written after
// chat.send and 7 tool calls reach the owner twice; a quiet post, a held or failed send and a post into another chat are no answer, and
// a person's line folded in later re-opens it. The input's last line tells the model so (closing-line.ts).
// A call turn's closing text (08.12.2026, free voice): the agent's work runs behind the voice, so once the voice has answered
// the person's line, that line has its answer – the closing text is the agent's own note (it read one aloud to the caller,
// about her, in the third person). Where no voice answered (it is off, failed or stayed silent) the closing text is the answer.
// Owns: that judgement. Never: posts, or touches the outbox rule (out.addressedChat).

import type { RuntimeServices } from '../contracts.ts';
/** BEFUND §3 + 09.12.2026 (task 3.4.32): a final text that is a written call (rebuild-text.ts writtenCall) is never posted. The
 * person who waits reads WRITTEN_CALL_LINE as a failed line with Retry; the next turn reads MIMICKED_NOTE. */
export const MIMICKED_NOTE = 'My last turn ended with a tool call written as text ("[ran …]", "<tool>…" or its JSON). Nothing of it ran: a tool runs only as a real tool call.';
export const WRITTEN_CALL_LINE = 'The model wrote its tool call as text instead of running it, so nothing ran. Press Retry, or pick a model that can use tools.';

/** 30.11.2026: the repair note of a turn that wrote nothing while a person's line in `chatId` awaited it. */
export const silentNote = (chatId: string): string => `My last turn ended without any text while a line in chat ${chatId} awaited an answer: nothing went there. If it still waits, I answer with a <chat to="${chatId}"> block.`;

/** Whether this run posted a text of its own into `chatId` (a block, `chat.send`, `wf send` or a tool). */
export function saidThisRun(services: Pick<RuntimeServices, 'db'>, input: { runId: string; agentId: string; chatId: string }): boolean {
  return services.db.get(`SELECT 1 AS n FROM messages WHERE run_id = ? AND author_id = ? AND conversation_id = ? AND kind = 'text'`, [input.runId, input.agentId, input.chatId]) !== undefined;
}

/** A call turn: its call and the newest message it started with (the person's line it is about is the newest up to there). */
export interface TurnCall { id: string; upTo: number }

/** Whether the free voice wrote after that line of the person (its rows: meta.call.voice 'talker', also one still streaming). */
function voiceAnswered(services: Pick<RuntimeServices, 'db'>, chatId: string, call: TurnCall): boolean {
  const ofCall = `conversation_id = ? AND kind = 'text' AND json_extract(meta, '$.call.id') = ?`;
  try {
    const line = services.db.get<{ seq: number | null }>(`SELECT max(seq) AS seq FROM messages WHERE ${ofCall} AND author_kind = 'human' AND seq <= ?`, [chatId, call.id, call.upTo])?.seq;
    if (line === undefined || line === null) return false;
    return services.db.get(`SELECT 1 AS n FROM messages WHERE ${ofCall} AND author_kind = 'agent' AND json_extract(meta, '$.call.voice') = 'talker' AND seq > ?`, [chatId, call.id, line]) !== undefined;
  } catch { return false; }
}

/** Whether the run's final text would be a second answer in `chatId` (see the header); the call's voice answering counts too. */
export function answeredAlready(services: Pick<RuntimeServices, 'db'>, input: { runId: string; agentId: string; chatId: string; call?: TurnCall }): boolean {
  if (input.call && voiceAnswered(services, input.chatId, input.call)) return true;
  try {
    return services.db.get(
      `SELECT 1 AS n FROM messages WHERE run_id = ? AND author_id = ? AND conversation_id = ? AND kind = 'text' AND state = 'final'
         AND COALESCE(json_extract(meta, '$.level'), CASE silent WHEN 1 THEN 'quiet' ELSE 'normal' END) <> 'quiet'
         AND seq > COALESCE((SELECT max(seq) FROM messages WHERE conversation_id = ? AND author_kind IN ('human', 'external') AND kind IN ('text', 'answer')), 0)`,
      [input.runId, input.agentId, input.chatId, input.chatId],
    ) !== undefined;
  } catch { return false; }
}
