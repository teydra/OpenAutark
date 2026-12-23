// Which agents of a chat are not woken by what a person says into the call there: one that left the call (tool call.leave, its
// voice hung up, never picked for it), and in a meeting whose voice left, also those that only listen – the people talk to each
// other then. An @mention wakes as ever; an agent called by its name is brought in by the Gate and hears the lines after it.
// Owns: that choice, for chat/delivery-route.ts. Never: a role, or a line typed into the chat beside the call.

import type { Message } from '../../../shared/model/chat.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { quiet } from '../call-row.ts';
import { justTheTwo } from '../voice/voice-leaves.ts';
import { callHub } from './hub-of.ts';

const NOBODY: ReadonlySet<string> = new Set();

export function deafAgents(s: Pick<RuntimeServices, 'chats'>, message: Message): ReadonlySet<string> {
  const callId = message.authorKind === 'human' ? message.meta?.call?.id : undefined;
  const state = callId === undefined ? undefined : quiet(() => callHub(s)?.byChat(message.conversationId), undefined);
  if (!state || state.callId !== callId) return NOBODY;
  const leadOut = state.agents.some((agent) => agent.agentId === state.lead && agent.role === 'out');
  const amongPeople = leadOut && !justTheTwo(s, state);
  return new Set(state.agents
    .filter((agent) => (agent.role === 'out' || (amongPeople && agent.role !== 'in')) && !message.mentions.includes(agent.agentId))
    .map((agent) => agent.agentId));
}
