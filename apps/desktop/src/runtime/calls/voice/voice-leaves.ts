// What ends when a call's live voice goes by itself: it said that it hangs up (hang-up.ts), or its last agent left (tool
// call.leave). Between one person and the voice that is the call itself; nobody cut the voice short, so it gets no silent last
// turn. In a meeting – a room, or a second person in the call or on the way into it – only the voice leaves: the agents it spoke
// for go out, and the person's device stays in with the chat's voice conversation, which wakes none of them (live/deaf-agents.ts).
// A seat in an outside meeting leaves that meeting.
// Owns: that choice. Never: the moment (hang-up.ts), the sessions (voice-calls.ts), or a person's own hang-up (leave-rule.ts).

import { VOICE_LEFT, type CallLiveHub, type CallLiveState } from '../../../shared/model/call-live.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { callRowId, quiet, writeCallRow } from '../call-row.ts';
import { leaveChat } from '../leave-rule.ts';
import type { Held } from './voice-held.ts';

export interface VoiceLeavesDeps {
  services(): RuntimeServices;
  hub?(): CallLiveHub | undefined;
  /** The whole call ends here, without a silent last turn (parting.ts). */
  endCall(callId: string): void;
  /** This voice alone goes; `reason` tells its device how to go on. */
  endVoice(held: Held, reason: string): void;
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

export function voiceLeaves(d: VoiceLeavesDeps, held: Held): void {
  const { callId } = held, s = d.services(), hub = d.hub?.(), state = hub?.state(callId);
  const ends = !held.seat && !held.mouth && justTheTwo(s, { conversationId: held.conversationId, people: state?.people ?? [] });
  quiet(() => s.log.info('call voice hangs up', { callId, engine: held.engine, ends: held.seat ? 'seat' : ends ? 'call' : 'voice', mic: held.levels?.map((one) => one.peak).join(' '), micLoudMs: held.loudAt === undefined ? undefined : s.clock.now() - held.loudAt }), undefined);
  if (held.seat) { held.seat.goodbye(); return; }
  if (ends) { hungUpBy(s, held, held.agentId); d.endCall(callId); return; }
  // a room's voice speaks for its lead, who may only be listening there (live/start-scope.ts)
  const mine = held.mouth ? [held.mouth.agentId] : (state?.agents ?? []).filter((agent) => agent.role === 'in' || (agent.role === 'listening' && (agent.agentId === held.agentId || agent.agentId === state?.lead))).map((agent) => agent.agentId);
  d.endVoice(held, VOICE_LEFT); // first: a voice that is gone needs no new rules for the roles below
  for (const agentId of mine) quiet(() => hub?.setRole(callId, agentId, 'out', `agent:${agentId}`, 'hung up'), undefined);
}
