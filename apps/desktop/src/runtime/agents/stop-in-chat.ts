// The chat's Stop button as one function (calls rebuilt, DESIGN §5.5 step 3): the agents running in a chat (its main-lane
// turn there, or still streaming an answer) stop – dispatcher.interrupt, abortTurn 'human', so the run's MCP lease is
// released and in-flight hub calls end – and the chat's splits stop too (B-057 S13). messages.stop
// uses it. It is pressed, never said: a line or a sentence in a call with "stop" in it goes to the agent as it is.
// Owns: who counts as running in a chat, and the order of the stop. Never: wakes or call state.

import type { RuntimeServices } from '../contracts.ts';
import { keepWhole } from './turn-wakes.ts';

/** Agents to stop in a chat: running there now (dispatcher), or still streaming a message. */
function runningIn(services: RuntimeServices, conversationId: string, agentId?: string): string[] {
  const out = new Set<string>();
  for (const item of services.dispatcher.activity()) {
    if (!item.split && item.conversationId === conversationId && (!agentId || item.agentId === agentId)) out.add(item.agentId); // B-057: a split's lane is stopped through its group
  }
  for (const message of services.chats.messages(conversationId, { limit: 30 })) {
    if (message.state === 'streaming' && message.authorKind === 'agent' && (!agentId || message.authorId === agentId)) out.add(message.authorId);
  }
  if (agentId) out.add(agentId);
  return [...out];
}

/**
 * Stops the agents running in `conversationId` (only `agentId` when given) and the chat's splits; resolves once their
 * turns ended (≤ 5 s, dispatcher.interrupt). `by`: who pressed it (the person's id) – the splits record it.
 * Returns the agents it stopped.
 */
export async function stopInChat(services: RuntimeServices, conversationId: string, agentId: string | undefined, by: string): Promise<string[]> {
  const agents = runningIn(services, conversationId, agentId);
  // interrupt() aborts each turn in this tick; the splits stop in the same tick, not after the turns settled.
  // B-057 S13: the person's Stop also ends the splits of this chat – of an agent whose only work here is splits, too.
  // Only here: dispatcher.interrupt never stops splits (a task's end or take-back must not end unrelated groups).
  // Kept in one piece (turn-wakes.ts): after a crash between the two the parts of a stopped turn would go on.
  const turns = keepWhole(services, () => {
    const stopping = agents.map((id) => services.dispatcher.interrupt(id, conversationId));
    try { services.splits?.stop({ conversationId, ...(agentId ? { agentId } : {}) }, by, undefined, true); } catch (error) {
      services.log.warn('stopping the splits of a chat failed', { conversationId, error: String(error) });
    }
    return stopping;
  });
  await Promise.all(turns);
  return agents;
}
