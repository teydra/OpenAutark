// Calls rebuilt (workspace DESIGN.md 07.12.2026 §5.2, package P4): wires the call's one voice session – the engine
// choice (codex-live, gpt-live, gpt-realtime, gemini-live) behind one seam (shared/model/call-live.ts
// LiveVoiceEngine) – into today's calls (runtime/calls/wiring.ts createCalls calls wireVoice after wireGate; stopCalls
// calls stopVoice). VoiceCalls (voice-calls.ts) holds the WebRTC sessions; socket engines stay on realtime/session.ts, each
// behind the voice seam (voice-engines.ts) and attached to the hub (voice-calls.ts).
// Owns: that wiring and its lookups. Never: provider protocol, tokens, another package's wiring.

import type { CallDevice, CallRecord } from '../../../shared/model/call.ts';
import type { VoiceEngineId, VoiceEngineOffer, VoiceTransport } from '../../../shared/model/call-live.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { liveHubOf } from '../live/live-wiring.ts';
import type { CallParts } from '../wiring.ts';
import { wsConnect } from '../wiring.ts';
import { stickyVoiceEngine } from '../../../shared/model/voice-choice.ts';
import { TRANSPORT } from './engine-choice.ts';
import type { LiveFetch } from './live-webrtc.ts';
import { refuseUnreached } from './reach.ts';
import { VoiceCalls } from './voice-calls.ts';

const voices = new WeakMap<object, VoiceCalls>();
const unwatch = new WeakMap<object, () => void>();
const ways = new WeakMap<object, LiveFetch>();

const realFetch: LiveFetch = (url, init) => fetch(url, init as RequestInit) as unknown as ReturnType<LiveFetch>;

/** The voice choice's default (voice-choice.ts): now and on every account change, written only when it differs. */
export function keepVoiceChoice(s: Pick<RuntimeServices, 'settings' | 'accounts'>): void {
  try {
    const engine = s.settings.get().voice?.engine;
    const next = stickyVoiceEngine(engine, s.accounts.list());
    if (next && next !== engine) s.settings.update({ voice: { engine: next } });
  } catch { /* settings or accounts not ready – the next account change tries again */ }
}

/** Starts the voice engines for this runtime. */
export function wireVoice(services: object, calls: CallParts, options: { fetch?: LiveFetch } = {}): void {
  const s = services as RuntimeServices, fetch = options.fetch ?? realFetch;
  ways.set(services, fetch);
  voices.set(services, new VoiceCalls({ services: () => s, log: calls.log, fetch, connect: wsConnect, hub: () => liveHubOf(services) }));
  keepVoiceChoice(s);
  unwatch.set(services, s.bus.on('account.upserted', () => keepVoiceChoice(s)));
}

/** Shutdown of the voice sessions. */
export function stopVoice(services: object): void {
  voices.get(services)?.stop();
  voices.delete(services);
  unwatch.get(services)?.();
  unwatch.delete(services);
}

/** The runtime's voice calls, or undefined (tests, headless setups). */
export const voiceCallsOf = (services: object): VoiceCalls | undefined => voices.get(services);

/** Before this device's Join takes a call from another PC: refuses it while no live voice can be reached from here (reach.ts). */
export async function voiceReached(services: RuntimeServices, record: CallRecord | undefined, device: CallDevice): Promise<void> {
  const voice = voices.get(services), fetch = ways.get(services);
  if (voice && fetch) await refuseUnreached(services, record, device, voice.candidates(), fetch);
}

/** The engine a call in this chat runs on and what the device connects to; undefined: no voice calls in this runtime. */
export function voiceOffer(services: object, wish?: VoiceEngineId): { engine: VoiceEngineId; transport: VoiceTransport; offer: VoiceEngineOffer } | undefined {
  const voice = voices.get(services);
  if (!voice) return undefined;
  const candidates = voice.candidates();
  const chosen = (wish && candidates.find((candidate) => candidate.offer.id === wish && candidate.offer.available)) || candidates.find((candidate) => candidate.offer.available);
  if (!chosen) return undefined;
  return { engine: chosen.offer.id, transport: TRANSPORT[chosen.offer.id], offer: chosen.offer };
}

/** Whether a live call can start now and, when not, why the first choice cannot; undefined: this runtime has no voice calls.
 *  The Manager's first message (onboarding/brief.ts) and app.status (context/setup-facts.ts) offer a call only by this. */
export function liveCallNow(services: object): { ready: boolean; why?: string } | undefined {
  const voice = voices.get(services);
  if (!voice) return undefined;
  if (voiceOffer(services)) return { ready: true };
  const why = voice.candidates()[0]?.offer.why;
  return { ready: false, ...(why ? { why } : {}) };
}
