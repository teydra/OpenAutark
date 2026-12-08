// Who the call voice (talker.ts) speaks as in a chat, and who speaks one of its answers.
// Owns: these two rules. Never: state, or a session.

import type { CallRecord } from '../../shared/model/call.ts';
import type { RuntimeServices } from '../contracts.ts';
import { voiceAgent } from './realtime/setup.ts';
import type { TalkTeam } from './talker-prompt.ts';
import { readVoice, sayableSoFar } from './voice-text.ts';

const quiet = <T>(read: () => T, fallback: T): T => { try { return read(); } catch { return fallback; } };

/** The chat's agents that are in it now, the ones at work first. */
export function agentsOf(s: RuntimeServices, conversationId: string): Array<{ id: string; name: string; paused: boolean }> {
  return quiet(() => s.chats.members(conversationId), []).filter((member) => member.kind === 'agent' && member.leftAt === undefined)
    .map((member) => s.org.get(member.memberId)).filter((agent) => agent && agent.archivedAt === undefined)
    .sort((a, b) => Number(a!.status === 'paused') - Number(b!.status === 'paused'))
    .map((agent) => ({ id: agent!.id, name: agent!.name, paused: agent!.status === 'paused' }));
}

/**
 * Who the voice speaks as: the agent who rang the call, else voiceAgent, else the chat's lead (KI-Runde 17.11.: every
 * call has a voice) – an agent whose work is paused only when every agent of the chat is. A call in a chat with more
 * agents has a team: that speaker first, every other agent listening.
 */
export function voiceOf(s: RuntimeServices, calls: { record(conversationId: string, callId: string): CallRecord | undefined } | undefined, conversationId: string, callId: string | undefined): { agentId?: string; team?: TalkTeam } {
  const record = callId ? quiet(() => calls?.record(conversationId, callId), undefined) : undefined;
  const active = agentsOf(s, conversationId);
  const atWork = active.filter((agent) => !agent.paused);
  const known = (id: string | undefined) => (id && (atWork.length ? atWork : active).some((agent) => agent.id === id) ? id : undefined);
  const speaker = known(record?.ring?.by) ?? known(quiet(() => voiceAgent(s, conversationId), undefined)) ?? known(quiet(() => s.chats.lead(conversationId), undefined)) ?? active[0]?.id;
  if (!speaker || active.length < 2 || !callId) return { agentId: speaker };
  const inCall = [speaker, ...(record?.agents ?? []).filter((id) => id !== speaker)].flatMap((id) => active.filter((agent) => agent.id === id));
  const ringBy = active.find((agent) => agent.id === record?.ring?.by)?.name;
  return { agentId: speaker, team: { callId, inCall, listening: active.filter((agent) => !inCall.includes(agent)), why: record?.ring?.why, ...(ringBy ? { ringBy } : {}) } };
}

/** Without a team the agent speaks; with one the `<as …>` tag names who does, and words without that tag are nobody. `known` false while the opening tag is still being written. */
export function speakerOf(call: { agentId: string; team?: TalkTeam }, text: string): { known: boolean; id: string } {
  if (!call.team) return { known: true, id: call.agentId };
  const as = readVoice(text).as;
  if (as !== undefined) {
    const wanted = as.trim().toLowerCase();
    const who = [...call.team.inCall, ...call.team.listening].find((agent) => agent.id.toLowerCase() === wanted || agent.name.toLowerCase() === wanted);
    return { known: true, id: who?.id ?? (wanted ? call.team.inCall[0]?.id ?? '' : '') };
  }
  return sayableSoFar(text).trim() ? { known: true, id: '' } : { known: false, id: '' };
}
