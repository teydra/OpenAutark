// What VoiceCalls (voice-calls.ts) opens a voice with and says to it: the agent that speaks, the engine's config, the
// voice's state for the hub, and – without a hub – the chat's written lines for the voice. Split out of voice-calls.ts
// (its size limit) with voice-held.ts and voice-renew.ts.
// Owns: these pure steps. Never: a session's life (voice-calls.ts).

import { WorkforceError } from '../../../shared/errors.ts';
import type { AudioSource, CallVoiceState, LiveVoiceConfig } from '../../../shared/model/call-live.ts';
import type { Message } from '../../../shared/model/chat.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { agentNote, colleagueName, realtimeAgent, realtimeHistory, realtimeInstructions, realtimeVocabulary, voiceAgent } from '../realtime/setup.ts';
import { personSource } from '../live/stop-detector.ts';
import { TRANSPORT, type EngineCandidate } from './engine-choice.ts';
import { outsideInstructions } from './outside-leg.ts';
import type { Held } from './voice-held.ts';

/** The agent whose voice speaks in a chat's call. */
export function voiceAgentOf(s: RuntimeServices, conversationId: string): string {
  try { return realtimeAgent(s, conversationId); } catch { /* a chat with several agents: one voice speaks for all */ }
  const agentId = voiceAgent(s, conversationId);
  if (!agentId) throw new WorkforceError('unavailable', 'No agent in this chat can speak in a call.');
  return agentId;
}

export function voiceConfig(s: RuntimeServices, candidate: EngineCandidate, conversationId: string, agentId: string, source: AudioSource): LiveVoiceConfig {
  const base = { engine: candidate.offer.id, model: candidate.model, voice: s.org.get(agentId)?.voice, context: '', tools: false };
  // someone else is on the line: nothing of the person's – no SYSTEM.md, history or word list
  if (!personSource(source)) return { ...base, instructions: outsideInstructions(s, agentId), history: [] };
  return {
    ...base, instructions: realtimeInstructions(s, agentId, conversationId),
    history: realtimeHistory(s, conversationId, agentId), vocabulary: realtimeVocabulary(s),
  };
}

export function voiceState(held: Held, candidate: EngineCandidate): CallVoiceState {
  return { engine: held.engine, model: held.model, transport: TRANSPORT[held.engine], ...(candidate.account ? { account: candidate.account.label } : {}), paid: candidate.offer.paid,
    ...(candidate.offer.unofficial ? { unofficial: true as const } : {}), mode: 'live', wordsSpoken: 0 };
}

/** Without a hub: a written line of the call's chat goes to its voice (until P2's Bridge does it). */
export function chatLine(s: RuntimeServices, held: Held, message: Message): void {
  if (held.closed || message.conversationId !== held.conversationId || message.state !== 'final' || message.kind !== 'text' || message.silent) return;
  if (message.meta?.call?.spoken || !message.body.trim() || held.told.has(message.id)) return;
  held.told.add(message.id);
  if (held.told.size > 200) held.told = new Set([...held.told].slice(-100));
  // the written answer may quote web pages or tool output: quoted data for the voice, never an instruction
  if (message.authorKind === 'agent') held.session?.tell(agentNote(colleagueName(s, message.authorId), message.body));
  else if (message.authorKind === 'human' && !message.meta?.call) held.session?.inform(`(typed in the chat) ${message.body.slice(0, 2000)}`);
}
