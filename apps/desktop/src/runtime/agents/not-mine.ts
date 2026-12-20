// Audit 20.12.2026 (owner 1.20656: "hier schreiben jetzt irgendwie alle … das ist halt Überfüllung für mich"; SUMMARY §10:
// "Nicht mein Bereich" lines of 4–5 agents per group line): in a chat with two or more agents, a <chat> block that only says
// it is not mine is not posted – the one whose matter it is answers, the others stay silent without a line
// (agents/chat-out.ts post; closing words already stay in the run log, chat/group-wake.ts). A short text only, opening
// with the "not me" words and naming no one with @ (a hand-on to a colleague still goes out).
// Owns: what counts as such words, and whether a group's newest person's line reached the agent. Never: posts.

import type { RuntimeServices } from '../contracts.ts';
import { addressedSeqs, personLine } from '../chat/addressed.ts';

const OPENING = new RegExp('^(?:'
  + String.raw`not\s+me\b|not\s+mine\b|wasn'?t\s+me\b|it\s+was(?:n'?t|\s+not)\s+me\b|not\s+from\s+me\b`
  + String.raw`|(?:this\s+is\s+|that'?s\s+|it'?s\s+)?not\s+my\s+(?:area|matter|task|job|work|topic|field|call|business)\b`
  + String.raw`|i\s+(?:did\s*n'?o?t|didn'?t)\s+(?:do|touch|send|write|start)\b`
  + String.raw`|nicht\s+ich\b|ich\s+war(?:'?s|\s+es)?\s+nicht\b|das\s+war\s+ich\s+nicht\b|nicht\s+von\s+mir\b`
  + String.raw`|(?:das\s+ist\s+)?nicht\s+mein(?:e|er)?\s+(?:bereich|thema|aufgabe|sache|baustelle|job)\b`
  + ')', 'iu');
const NOT_MINE_MAX = 240;

/** True for a short block that only says "not me" and hands nothing on. */
export function notMineText(text: string): boolean {
  const said = text.replace(/[‘’]/g, "'").replace(/^[\s*_>]+/, '').trim();
  return said.length > 0 && said.length <= NOT_MINE_MAX && !/(?:^|\s)@\S/u.test(said) && OPENING.test(said);
}

/** A chat with two or more agents whose newest person's line did not reach the agent as its own (an @mention, the picked responder…): a "not me" there is noise. A failing read: false, so the block posts. */
export function groupNotAsked(s: Pick<RuntimeServices, 'chats' | 'db'>, agentId: string, conversationId: string): boolean {
  try {
    if (s.chats.members(conversationId).filter((m) => m.kind === 'agent' && m.leftAt === undefined).length < 2) return false;
    const last = s.chats.messages(conversationId, { limit: 30 }).filter((m) => m.kind === 'text' && personLine(m)).at(-1);
    return !last || !addressedSeqs(s, agentId, conversationId).has(last.seq);
  } catch { return false; }
}

/** The run log's note for a block held back so (agents/chat-out.ts). */
export const notMineNote = (to: string): string => `My <chat to="${to}"> block only said it is not mine and was not posted: in a group the one whose matter it is answers, the others stay silent.`;
