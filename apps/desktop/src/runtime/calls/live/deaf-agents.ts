// Which agents of a chat are not woken by what a person says into the call there: one that left the call (tool call.leave, its
// voice hung up, never picked for it), and in a meeting whose voice left, also those that only listen – the people talk to each
// other then. An @mention wakes as ever; an agent called by its name is brought in by the Gate and hears the lines after it.
// Owns: that choice, for chat/delivery-route.ts and the Gate (gate-wiring.ts). Never: a role, or a line typed into the chat beside the call.

import type { CallLiveState } from '../../../shared/model/call-live.ts';
import type { Message } from '../../../shared/model/chat.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { quiet } from '../call-row.ts';
import { justTheTwo } from '../voice/voice-leaves.ts';
import { callHub } from './hub-of.ts';

const NOBODY: ReadonlySet<string> = new Set();

/** The voice left a meeting, and its lead with it: the people talk to each other. While a voice is still in, a lead that left changes nothing: it speaks for the others. */
export function amongPeople(s: Pick<RuntimeServices, 'chats'>, state: CallLiveState): boolean {
  return state.voice !== undefined && state.agents.some((agent) => agent.agentId === state.lead && agent.role === 'out')
    && !quiet(() => callHub(s)?.hasVoice(state.callId), false) && !justTheTwo(s, state);
}

export function deafAgents(s: Pick<RuntimeServices, 'chats'>, message: Message): ReadonlySet<string> {
  const callId = message.authorKind === 'human' ? message.meta?.call?.id : undefined;
  const state = callId === undefined ? undefined : quiet(() => callHub(s)?.byChat(message.conversationId), undefined);
  if (!state || state.callId !== callId) return NOBODY;
  const people = amongPeople(s, state);
  return new Set(state.agents
    .filter((agent) => (agent.role === 'out' || (people && agent.role !== 'in')) && !message.mentions.includes(agent.agentId))
    .map((agent) => agent.agentId));
}
