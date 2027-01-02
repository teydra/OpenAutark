// Agents that go on alone in a room (Stanislaus, 2 Jan 2027: they may stay and talk there without a live model running the
// whole time): with no person in it no call is open, they write to each other in the room's chat. When a person opens the
// room again, those still at it are in the call from the first moment, so the live voice is there at once.
// Talking means: one agent addressed another with @, after the last call ended and within STILL_MS. A report to nobody is
// no talk. A room that asks before it lets an agent in keeps asking.
// Owns: who is still talking. Never: seats (start-scope.ts), the row (call-row.ts) or who a line wakes (chat/delivery-route.ts).

import { callLine, callRecord } from '../../../shared/model/call.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { quiet } from '../call-row.ts';
import { agentAdmitted } from '../topics/admission.ts';
import { chatAgents, startsEmpty } from './calls-chat.ts';

/** How long after its last line to another agent an agent counts as still at it. */
export const STILL_MS = 10 * 60_000;
/** So many of the chat's newest rows are read. */
const ROWS = 300;

/** The agents of this room that are talking with each other right now, in the order they began; none outside a room. */
export function stillTalking(s: Pick<RuntimeServices, 'db' | 'chats' | 'org' | 'clock'>, conversationId: string): string[] {
  if (!startsEmpty(s, conversationId)) return [];
  const rows = quiet(() => s.chats.messages(conversationId, { limit: ROWS }), []);
  const since = Math.max(s.clock.now() - STILL_MS, ...rows.map((row) => callRecord(row)?.endedAt ?? 0));
  const here = new Set(quiet(() => chatAgents(s, conversationId), []).map((agent) => agent.id).filter((id) => agentAdmitted(s, conversationId, '', id)));
  const talking = new Set<string>();
  for (const row of rows) {
    if (row.createdAt <= since || row.authorKind !== 'agent' || row.kind === 'status' || callLine(row) || !here.has(row.authorId)) continue;
    const others = row.mentions.filter((id) => id !== row.authorId && here.has(id));
    if (others.length) for (const id of [row.authorId, ...others]) talking.add(id);
  }
  return [...talking];
}
