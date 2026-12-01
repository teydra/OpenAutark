// The line above the composer in the person's 1:1 with a paused agent: what they write there waits for Resume (the
// runtime keeps the wake, agents/dispatcher.ts); while a turn of the agent still runs, it says that the pause holds
// from that turn's end. Every other chat, and an agent that is not paused: no line.
// Owns: that line's markup. Never: pauses or resumes anyone (team/menus.ts).

import type { ConversationSummary } from '../../shared/model/chat.ts';
import { agentMap } from '../lib/store.ts';
import { pausedChatLine } from '../team/model.ts';
import { liveByAgent } from '../team/org-state.ts';
import { directAgent } from './list-order.ts';

export function PausedHint(props: { chat: ConversationSummary }) {
  const id = directAgent(props.chat, agentMap.value);
  const agent = id ? agentMap.value.get(id) : undefined;
  if (agent?.status !== 'paused') return null;
  return <p class="paused-hint" role="status">{pausedChatLine(agent.name, liveByAgent.value.has(agent.id))}</p>;
}
