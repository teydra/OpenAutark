// A goodbye belongs to the agent whose voice said it, not to everyone sharing the line. In a room or a group call
// others keep their voices, the shared ear and their seats. Only the last speaker takes the live voice with it; the
// person's device stays in the meeting. Between just one person and the voice the call ends without a silent last turn.
// Ending a meeting for everybody is a separate request to its host, never a variant of leaving.
// Owns: that choice. Never: the moment (hang-up.ts), the sessions (voice-calls.ts), or a person's own hang-up (leave-rule.ts).

import { personSource, VOICE_LEFT, type CallLiveHub, type CallLiveState } from '../../../shared/model/call-live.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { callRowId, quiet, writeCallRow } from '../call-row.ts';
import { leaveChat } from '../leave-rule.ts';
import type { Held } from './voice-held.ts';

export interface VoiceLeavesDeps {
  services(): RuntimeServices;
  hub?(): CallLiveHub | undefined;
  /** The whole call ends here, without a silent last turn (parting.ts). */
  endCall(callId: string): boolean;
  /** This voice alone goes; `reason` tells its device how to go on. */
  endVoice(held: Held, reason: string, lastMouth?: boolean): void;
  requestRoomEnd(s: RuntimeServices, conversationId: string, callId: string, agentId: string): boolean;
}

/** One person talks with the voice alone: with it the call is over. */
export function justTheTwo(s: Pick<RuntimeServices, 'chats'>, call: Pick<CallLiveState, 'conversationId' | 'people'>): boolean {
  if (leaveChat(s, call.conversationId).room) return false;
  return call.people.filter((person) => person.state === 'in' || person.state === 'ringing').length <= 1;
}

/** `agentId` hangs up: the row says so before the call ends, for a device that reads its end there (shared/voice/conversation.ts). */
export function hungUpBy(s: RuntimeServices, call: Pick<CallLiveState, 'callId' | 'conversationId'>, agentId: string): void {
  const rowId = callRowId(s, call.conversationId, call.callId);
  if (rowId) writeCallRow(s, rowId, (record) => ({ ...record, hungUp: agentId }));
}

export function voiceLeaves(d: VoiceLeavesDeps, held: Held, said: boolean, intent: 'leave' | 'end' = 'leave', speaker?: string): void {
  const { callId, conversationId } = held, s = d.services(), hub = d.hub?.(), state = hub?.state(callId);
  const agentId = held.mouth?.agentId ?? (said ? speaker : held.lastAgent);
  const role = state?.agents.find((agent) => agent.agentId === agentId)?.role;
  const present = role === 'in' || role === 'listening'; // in rooms the lead may only be listening
  if (intent === 'end') {
    // Words are never proof of authority. Even a failed request cannot turn into a goodbye.
    if (!held.seat && agentId && present && state?.conversationId === conversationId && personSource(held.source)) {
      const asked = quiet(() => d.requestRoomEnd(s, conversationId, callId, agentId), false);
      quiet(() => s.log.info('call voice requests meeting end', { callId, agentId, asked }), undefined);
      // Unkeyed context only: no chat entry, spoken turn or replay on a renewed voice.
      const notice = asked ? 'The host has been asked. The meeting has not ended.' : 'No new request reached the host. The meeting has not ended.';
      quiet(() => held.session?.inform(notice), undefined);
    }
    return;
  }
  const done = (ends: 'seat' | 'call' | 'voice' | 'agent') => quiet(() => s.log.info('call voice hangs up', {
    callId, agentId, engine: held.engine, ends, mic: held.levels?.map((one) => one.peak).join(' '),
    micLoudMs: held.loudAt === undefined ? undefined : s.clock.now() - held.loudAt,
  }), undefined);
  if (held.seat) { held.seat.goodbye(); done('seat'); return; }
  if (!agentId || (state ? state.conversationId !== conversationId : held.viaHub)) return;

  // A room's lead can speak through the shared voice while only listening. Preserve it when a guest leaves.
  const hasSpeaker = (call: CallLiveState) => call.agents.some((agent) => agent.agentId !== agentId && (agent.role === 'in'
    || (agent.role === 'listening' && agent.agentId === call.lead && leaveChat(s, conversationId).room)));
  // A tool already removed its agent. Another agent coming in during playback cancels that last departure.
  const others = state && hasSpeaker(state);
  if (!said && (others || present)) return;
  if (state && !present && !(role === 'out' && agentId === held.lastAgent && !others)) return;

  if (!others && !held.mouth && justTheTwo(s, { conversationId, people: state?.people ?? [] })) {
    hungUpBy(s, held, agentId);
    if (d.endCall(callId)) done('call');
    return;
  }
  if (present) {
    // setRole publishes the actual exit and gives the shared voice a new brief. A failed exit keeps the line.
    const after = quiet(() => hub?.setRole(callId, agentId, 'out', `agent:${agentId}`, 'hung up'), undefined);
    if (!after?.agents.some((agent) => agent.agentId === agentId && agent.role === 'out')) return;
    const speaking = hasSpeaker(after);
    if (!held.mouth && speaking) { done('agent'); return; }
    // When the shared speaker already left and this mouth was the last active agent, nobody needs the shared ear.
    const lastMouth = !!held.mouth && !speaking && after.agents.some((agent) => agent.agentId === after.lead && agent.role === 'out');
    d.endVoice(held, VOICE_LEFT, lastMouth);
  } else d.endVoice(held, VOICE_LEFT);
  done('voice');
}
