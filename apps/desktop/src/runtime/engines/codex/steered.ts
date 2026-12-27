// A line given to a running Codex turn, and when the model has it (CEO 25.12.2026, 26.1.15: the bold ticks).
// Codex takes a steered line at once but keeps it in a queue: it echoes the line as a userMessage item (with our
// clientUserMessageId as clientId) when it puts it into its next request, and after a compaction in the middle of a turn a
// request goes out without the queue (core/src/session/turn.rs of 0.177.4: can_drain_pending_input). So a line is had at the
// first new item or word of the model after its echo; a late end of an older command and a compaction say nothing about it.
// A Codex without that id never says so, and the line's ticks wait for the end of the turn.
// Owns: turn/steer for a person's line, and that sign. Never: decides what is steered (agents/dispatch-steer.ts).

import { randomUUID } from 'node:crypto';
import type { RpcNote } from '../line-rpc.ts';
import { isRecord, str } from '../shared.ts';
import type { TurnControl } from './turn.ts';

/** The steered lines no model request is known to have, by the id each was sent with; `sent`: Codex echoed it, so its next request holds it. */
export type Steered = Map<string, { taken: () => void; sent: boolean }>;

/** Items that are no answer of the model: the app-server's echo of what goes into a request, and what a sub agent does beside it. */
export const INPUT_ITEMS: ReadonlySet<string> = new Set(['userMessage', 'hookPrompt', 'functionCallOutput', 'subAgentActivity']);

/** Gives a line to the running turn; `taken` is called once the model has it. False before the turn started; a refusal of Codex throws. */
export async function steerTurn(control: TurnControl | undefined, text: string, taken?: () => void): Promise<boolean> {
  if (!control?.turnId) return false;
  const id = taken && randomUUID();
  if (id) (control.steered ??= new Map()).set(id, { taken, sent: false }); // before the request: the echo may come before its answer
  try {
    await control.rpc.request('turn/steer', { threadId: control.threadId, expectedTurnId: control.turnId, ...(id ? { clientUserMessageId: id } : {}), input: [{ type: 'text', text, text_elements: [] }] });
  } catch (error) {
    if (id) control.steered?.delete(id);
    throw error;
  }
  return true;
}

/** A note of the turn: a steered line's echo, or the model's answer to the request that holds it. */
export function tellSteered(steered: Steered | undefined, note: RpcNote): void {
  if (!steered?.size) return;
  const item = isRecord(note.params.item) ? note.params.item : undefined;
  const type = str(item?.type) ?? '';
  if (type === 'userMessage') {
    const line = steered.get(str(item?.clientId) ?? '');
    if (line) line.sent = true;
    return;
  }
  const answers = note.method === 'item/agentMessage/delta' || note.method.startsWith('item/reasoning/')
    || (note.method === 'item/started' && type !== '' && type !== 'contextCompaction' && !INPUT_ITEMS.has(type));
  if (!answers) return;
  for (const [id, line] of steered) if (line.sent) { steered.delete(id); line.taken(); }
}
