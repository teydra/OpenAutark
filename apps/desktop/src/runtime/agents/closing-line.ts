// 09.12.2026 (task 3.4.46, the owner: agents wrote about him in his own 1:1): the one line that tells an agent who gets its closing
// words – the chat turn-finish.ts personChat will post them to, said in the agent's own voice. It ends a turn's input
// (turn-prepare.ts) and a line folded into a running turn that changes the target (dispatch-steer.ts). No target: no line (the
// prompt says they then reach nobody); a call turn's closing words are spoken, so it has none.
// 11.12.2026 (3.4.46 proof, turn 9: "Danke, passt." got a status report): "the result, a question … or a step …" asked for content
// a thanks does not have, so Haiku 5.5 filled it with open reminders and questions again (replayed 8/8). "My answer to their line …
// and nothing more" gave 8/8 one- or two-sentence replies; that list stays where it lives, the standard's Writing bullet.
// Owns: that wording and the question "who", asked of personChat/personLine – never a second routing rule.

import type { RuntimeServices } from '../contracts.ts';
import type { Message } from '../../shared/model/chat.ts';
import { renderContext } from '../context/delta.ts';
import { authorName, labelTitle } from '../context/render.ts';
import { callRunning } from '../calls/call-log.ts';
import { personChat, personLine, type ClosingPlan } from './turn-finish.ts';
import type { TurnControl, TurnPlan, TurnRequest } from './turn-types.ts';

/** The line itself, for the person `line` is from (undefined: an answer to the agent's own request, no line – the owner) in `chatId`. */
export function closingText(services: RuntimeServices, agentId: string, chatId: string, line?: Message): string {
  const ctx = renderContext(services, agentId);
  const title = labelTitle(ctx, chatId);
  return `→ My closing words go to ${line ? authorName(ctx, line) : ctx.humanName} in ${chatId}${title ? ` "${title}"` : ''}: my answer to ${line ? 'their line' : 'what they asked'}, to them as "you" and nothing more – what they already heard from me stays out; no team news, no notes on my own work. A line I post to ${chatId} in this turn after theirs, not quiet, replaces them.`;
}

/** The last line of a turn's input; `cursor` is what the turn has of its chat (finishTurn's `had`). */
export function closingLine(services: RuntimeServices, plan: TurnPlan, request: TurnRequest, cursor: number): string | undefined {
  if (plan.callId && plan.conversationId && callRunning(services, plan.conversationId, plan.callId)) return undefined;
  const chatId = personChat(services, plan, request, cursor);
  return chatId ? closingText(services, plan.agent.id, chatId, personLine(services, plan, request, cursor)) : undefined;
}

/**
 * The line for lines just folded into a running turn: a person's line among them (own chat: after `from` up to `upTo`; another
 * chat: `others` already holds it) is the newest one, so its chat now gets the closing words. None when the fold has no such line.
 */
export function steeredClosingLine(services: RuntimeServices, agentId: string, control: Pick<TurnControl, 'lastSeq' | 'steeredSeq' | 'others' | 'unconfirmed'>, fold: { chatId: string; from: number; upTo: number; own: boolean }): string | undefined {
  const plan: ClosingPlan = { agent: { id: agentId }, conversationId: fold.own ? fold.chatId : undefined, memberCursor: fold.from };
  const line = personLine(services, plan, { control }, fold.upTo);
  return line && line.conversationId === fold.chatId ? closingText(services, agentId, fold.chatId, line) : undefined;
}
