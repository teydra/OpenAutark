// My live block again in the running turn once the engine shortened its context by itself (Claude Code, Codex: the event
// 'compacted'). Without it the rest of the turn – it can last an hour – knows neither its tasks and models nor where it is, and
// may miss a must-not line of the person: only the next turn was given everything again (volatile-delta.ts). It comes as
// a fresh note (app-notes.ts) with the turn's next Autark tool result: every live section as it is at that moment, without the
// context size (the stored one is from before), what changed in the standing text since the session began (the system prompt itself
// survives a compaction), my handover on this lane, and on my main lane, and in a part that stays in a chat, the person's
// open lines (whose they are: context/orders.ts), those this turn was given among them.
// Owns: what that note holds. Never: records it as sent – what the session holds stays uncertain until the next turn gave it all –,
// harms the turn (a log line, and it goes on), or tells an engine anything.

import type { RuntimeServices } from '../contracts.ts';
import { MAIN_THREAD } from '../../shared/model/origin.ts';
import { contextText, standingText } from '../engines/shared.ts';
import { handoverAgain, readOrders } from '../context/fresh-start.ts';
import { ordersText } from '../context/orders.ts';
import { addFreshNote } from './app-notes.ts';
import { CONTEXT_PREFIX, withoutContextLine } from './compact.ts';
import { standingNews, standingOf, startOf } from './stable-delta.ts';
import { type attemptContext, volatileDelta } from './volatile-delta.ts';
import { hadTo, type RoutedTurn, type TurnPlan, type TurnRequest } from './turn-types.ts';

export const LIVE_AGAIN = 'My context was shortened in the middle of this turn, so my live block stands here again, as things are now:';
const NAME = 'My live block again after the engine compacted';

/** How far this turn has each chat: the person's lines up to there are its own, though its read cursor moves only at its end. */
function reachedChats(plan: TurnPlan, turn: RoutedTurn, { control }: TurnRequest): Map<string, number> {
  const own = plan.conversationId;
  const reached = new Map([...control.others?.keys() ?? []].map((chatId) => [chatId, hadTo(control, chatId, own)]));
  if (own) reached.set(own, Math.max(turn.lastSeq, hadTo(control, own, own)));
  return reached;
}

type Attempt = ReturnType<typeof attemptContext>;

function liveAgain(services: RuntimeServices, plan: TurnPlan, turn: RoutedTurn, request: TurnRequest, session: string | undefined, attempt: Attempt): string {
  const agent = services.org.get(plan.agent.id) ?? plan.agent; // the plan's is from the turn's start
  const prompt = services.context.prompt({ agent, conversationId: plan.conversationId, taskId: plan.task?.id, thread: plan.thread, mode: plan.mode, route: turn.route });
  const sections = prompt.sections && withoutContextLine(prompt.sections);
  // A part has a chat in its plan only while it stays there; any other part has no lines of the person.
  const open = (plan.split ? plan.conversationId : plan.thread === MAIN_THREAD)
    ? readOrders(services, { agentId: agent.id, reached: reachedChats(plan, turn, request), forPart: plan.split?.splitId }) : undefined;
  const shown = sections && volatileDelta(sections, attempt.after?.sections);
  const live = contextText([handoverAgain(services, agent.id, plan.thread), shown ? shown.text : prompt.volatile, open && ordersText(open)].filter(Boolean).join('\n\n'));
  const began = session ? startOf(services.db, { agentId: agent.id, conversationId: plan.thread, engine: turn.engine.id }, session) : undefined;
  const news = standingText(standingNews(standingOf(prompt.stableSections ?? []), began, attempt.after?.told));
  if (!live && !news) return '';
  // Not proof of delivery: remember what may need retracting if it changes back before the next turn.
  attempt.compact(session, { sections: shown?.sections ?? {}, told: news ? 'uncertain' : undefined });
  for (const section of sections ?? []) if (!section.failed) section.given?.(); // told now: no later note says it again (context/read-receipts.ts)
  return [LIVE_AGAIN, live, news].filter(Boolean).join('\n\n');
}

/** The engine compacted: the running turn gets its live block with its next Autark tool result, once however often it compacted before that. */
export function bringLiveAgain(services: RuntimeServices, plan: TurnPlan, turn: RoutedTurn, request: TurnRequest, session: () => string | undefined, attempt: Attempt): void {
  addFreshNote(request.runId, NAME, () => {
    try { return liveAgain(services, plan, turn, request, session(), attempt); } catch (error) {
      services.log.warn('the live block could not be given again after a compaction', { runId: request.runId, error: String(error) });
      return '';
    }
  }, (text) => text.startsWith(CONTEXT_PREFIX)); // a size still waiting to be told is from before
}
