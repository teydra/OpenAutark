// Calls rebuilt (workspace DESIGN.md 07.12.2026 §5.2, package P4): wires the call's one voice session – the engine
// choice (codex-live, gpt-live, gpt-realtime, gemini-live, the talker) behind one seam (shared/model/call-live.ts
// LiveVoiceEngine) – into today's calls (runtime/calls/wiring.ts createCalls calls wireVoice after wireGate; stopCalls
// calls stopVoice). VoiceCalls (voice-calls.ts) holds the WebRTC sessions; socket engines stay on realtime/session.ts and
// the talker on talker.ts, each behind the voice seam (voice-engines.ts) and attached to the hub (voice-calls.ts).
// voiceUsesTalker: the talker opens with a call only when Auto picks it (no double voice in a realtime call); a leg that
// finds no engine, or a live voice that fails, starts it after all (startTalker); once the talker holds a call (holdTalker)
// its session joins the hub.
// Owns: that wiring and its lookups. Never: provider protocol, tokens, another package's wiring.

import type { VoiceEngineId, VoiceEngineOffer, VoiceTransport } from '../../../shared/model/call-live.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { liveHubOf } from '../live/live-wiring.ts';
import type { CallParts } from '../wiring.ts';
import { wsConnect } from '../wiring.ts';
import { TRANSPORT } from './engine-choice.ts';
import type { LiveFetch } from './live-webrtc.ts';
import { VoiceCalls } from './voice-calls.ts';

const voices = new WeakMap<object, VoiceCalls>();
const talkers = new WeakMap<object, CallParts['talker']>();

const realFetch: LiveFetch = (url, init) => fetch(url, init as RequestInit) as unknown as ReturnType<LiveFetch>;

/** Starts the voice engines for this runtime. */
export function wireVoice(services: object, calls: CallParts, options: { fetch?: LiveFetch } = {}): void {
  const s = services as RuntimeServices;
  voices.set(services, new VoiceCalls({ services: () => s, log: calls.log, fetch: options.fetch ?? realFetch, connect: wsConnect, hub: () => liveHubOf(services), callTalker: calls.talker, talker: (conversationId, callId) => startTalker(services, conversationId, callId) }));
  talkers.set(services, calls.talker);
}

/** Shutdown of the voice sessions. */
export function stopVoice(services: object): void {
  voices.get(services)?.stop();
  voices.delete(services);
  talkers.delete(services);
}

/** The runtime's voice calls, or undefined (tests, headless setups). */
export const voiceCallsOf = (services: object): VoiceCalls | undefined => voices.get(services);

/** Whether the call's voice is the talker (runtime/calls/talker.ts) – then its session opens with the call. */
export function voiceUsesTalker(services: object, callId: string): boolean {
  const voice = voices.get(services);
  if (!voice) return true;
  try { return voice.usesTalker(callId); } catch { return true; }
}

/** A leg found no live engine: the talker speaks after all. */
export function startTalker(services: object, conversationId: string, callId: string): void {
  try { talkers.get(services)?.started(conversationId, callId); } catch { /* no talker here */ }
}

/** The engine a call in this chat runs on and what the device connects to; undefined: no voice calls in this runtime. */
export function voiceOffer(services: object, _conversationId: string, _deviceKey: string, wish?: VoiceEngineId): { engine: VoiceEngineId; transport: VoiceTransport; offer: VoiceEngineOffer } | undefined {
  const voice = voices.get(services);
  if (!voice) return undefined;
  const candidates = voice.candidates();
  const chosen = (wish && candidates.find((candidate) => candidate.offer.id === wish && candidate.offer.available)) || candidates.find((candidate) => candidate.offer.available);
  if (!chosen) return undefined;
  return { engine: chosen.offer.id, transport: TRANSPORT[chosen.offer.id], offer: chosen.offer };
}
