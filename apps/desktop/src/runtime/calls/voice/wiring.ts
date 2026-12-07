// Calls rebuilt (workspace DESIGN.md 07.12.2026 §5.2, package P4): wires the call's one voice session – the engine
// choice (codex-live, gpt-live, gpt-realtime, gemini-live, the talker) behind one seam (shared/model/call-live.ts
// LiveVoiceEngine) – into today's calls (runtime/calls/wiring.ts createCalls calls wireVoice after wireGate; stopCalls
// calls stopVoice). The contract's first version (PR-0) keeps today's behaviour: the talker speaks in every call
// (voiceUsesTalker true) and no device gets an engine offer (voiceOffer undefined – the device's own start path).
// Owns: that wiring and its two lookups. Never: provider protocol, tokens, another package's wiring.

import type { VoiceEngineId, VoiceEngineOffer, VoiceTransport } from '../../../shared/model/call-live.ts';
import type { CallParts } from '../wiring.ts';

/** Starts the voice engines for this runtime (PR-0: nothing yet). */
export function wireVoice(_services: object, _calls: CallParts): void {}

/** Shutdown of the voice sessions (PR-0: nothing yet). */
export function stopVoice(_services: object): void {}

/** Whether the call's voice is the talker (runtime/calls/talker.ts) – then its session opens with the call (PR-0: always, as today). */
export function voiceUsesTalker(_services: object, _callId: string): boolean {
  return true;
}

/** The engine a call in this chat runs on for this device and what the device connects to; undefined: today's start path (PR-0). */
export function voiceOffer(_services: object, _conversationId: string, _deviceKey: string, _wish?: VoiceEngineId): { engine: VoiceEngineId; transport: VoiceTransport; offer: VoiceEngineOffer } | undefined {
  return undefined;
}
