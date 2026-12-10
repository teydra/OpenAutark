// Calls rebuilt (workspace DESIGN.md 07.12.2026 §5.2, package P4): the one place that turns an engine choice into the engine
// behind the call's voice seam (shared/model/call-live.ts LiveVoiceEngine) – codex-live and gpt-live (WebRTC, the leg's
// SDP offer), gpt-realtime and gemini-live (the provider's socket, audio through the leg's onAudio), the talker (the call's
// running CallTalker). VoiceCalls (voice-calls.ts) decides which one a call runs on and holds the session; this file only
// builds the engine. A key is read at the moment a session opens and lives in that engine's closure only.
// Owns: that mapping. Never: the choice, the session registry, a token or key beyond open().

import { WorkforceError } from '../../../shared/errors.ts';
import type { LiveVoiceEngine, LiveVoiceSession } from '../../../shared/model/call-live.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { CallTalker } from '../talker.ts';
import type { SocketFactory, VoiceEngine } from '../realtime/engine.ts';
import { CodexLive, type LiveEngineDeps } from './codex-live.ts';
import type { EngineCandidate } from './engine-choice.ts';
import { GptLive } from './gpt-live.ts';
import type { LiveFetch } from './live-webrtc.ts';
import { createSocketVoice } from './socket-voice.ts';
import { createTalkerVoice } from './talker-voice.ts';

export interface EngineDeps {
  services: () => RuntimeServices;
  fetch: LiveFetch;
  connect: SocketFactory;
  /** The runtime's talker, the free voice. */
  talker?: CallTalker;
  /** Tests: the provider session of a socket engine instead of the adapter. */
  socketEngine?: (key: string, baseUrl: string | undefined) => VoiceEngine;
}

/** What one call's leg gives its engine. */
export interface EngineLegs {
  callId: string;
  conversationId: string;
  /** WebRTC engines: the device relay (only when the runtime's sideband fails) and the playback cut of a stop. */
  relay?: (event: Record<string, unknown>) => void;
  cut?: (on: boolean) => void;
  /** Socket engines: where the voice's answer audio goes (PCM16 LE mono 24 kHz). */
  onAudio?: (pcm: Uint8Array) => void;
}

/** The engine of `candidate` for one call; a provider key is read when the session opens. */
export function engineFor(candidate: EngineCandidate, deps: EngineDeps, legs: EngineLegs): LiveVoiceEngine {
  const id = candidate.offer.id;
  if (id === 'talker') {
    if (!deps.talker) throw new WorkforceError('unavailable', 'The free voice is not running in this runtime.');
    return createTalkerVoice({ services: deps.services, talker: deps.talker, conversationId: legs.conversationId, callId: legs.callId });
  }
  const account = candidate.account;
  if (!account) throw new WorkforceError('unavailable', 'No account serves this voice.');
  const live: LiveEngineDeps = { fetch: deps.fetch, connect: deps.connect, relay: legs.relay, cut: legs.cut,
    back: (info) => { try { deps.services().log.info('call voice sideband back', { callId: legs.callId, engine: id, ...info }); } catch { /* no log */ } } };
  if (id === 'codex-live') return new CodexLive(account, live);
  const apiKey = async (): Promise<string> => {
    const key = (await deps.services().accounts.apiKey(account.id)) ?? '';
    if (!key) throw new WorkforceError('unavailable', `${id === 'gpt-live' ? 'GPT-Live' : 'Realtime voice'} needs the API key of ${account.label}.`);
    return key;
  };
  if (id === 'gpt-live') {
    return { id, open: async (config, events, media, signal) => { const key = await apiKey(); return new GptLive(() => key, live).open(config, events, media, signal); } };
  }
  return {
    id,
    open: async (config, events, media, signal) => createSocketVoice({ engine: id, account, key: await apiKey(), connect: deps.connect, onAudio: legs.onAudio, provider: deps.socketEngine }).open(config, events, media, signal),
  };
}

/** The session the hub holds also tells the leg: a stop's interrupt cuts the provider's answer and what the device has not played. */
export function cutsLeg(session: LiveVoiceSession, cut: () => void): LiveVoiceSession {
  return {
    transport: session.transport,
    interrupt: (playedMs) => { try { session.interrupt(playedMs); } finally { cut(); } },
    inform: (text, key) => session.inform(text, key), tell: (text) => session.tell(text), redirect: (text) => session.redirect(text), setQuiet: (quiet) => session.setQuiet(quiet), close: () => session.close(),
    ...(session.sendAudio ? { sendAudio: (pcm: Uint8Array) => session.sendAudio!(pcm) } : {}),
    ...(session.typed ? { typed: (text: string) => session.typed!(text) } : {}),
    ...(session.drain ? { drain: (maxMs: number) => session.drain!(maxMs) } : {}),
  };
}
