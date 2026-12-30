// Calls rebuilt (workspace DESIGN.md 07.12.2026 §5.2, package P4): the one place that turns an engine choice into the engine
// behind the call's voice seam (shared/model/call-live.ts LiveVoiceEngine) – codex-live and gpt-live (WebRTC, the leg's
// SDP offer, sideband in live-webrtc.ts), gpt-realtime and gemini-live (the provider's socket, audio through the leg's onAudio).
// VoiceCalls (voice-calls.ts) decides which one a call runs on and holds the session; this file only builds the engine.
//   – codex-live: GPT-Live on a ChatGPT plan through a Codex login. OpenAI's docs name no audio for a plan login, so this way
//     may end one day; the call then takes the next engine. The login's token is read when the call is created (login-token.ts) and lives only in this call's route.
//   – gpt-live: the official GPT-Live on an OpenAI API key, paid at list price, so engine-choice.ts asks the cost lock first.
// A key or token is read at the moment a session opens and lives in that engine's closure only.
// On an API key the newest live model opens first and the tested one stands behind it (realtime/newest.ts).
// Owns: that mapping. Never: the choice, the session registry, refreshing a login, logging or returning a token or key.

import { WorkforceError } from '../../../shared/errors.ts';
import type { StopSignal } from '../../../shared/flow/pending.ts';
import type { LiveVoiceConfig, LiveVoiceEngine, LiveVoiceEvents, LiveVoiceSession } from '../../../shared/model/call-live.ts';
import type { Account } from '../../../shared/model/providers.ts';
import { PERSON_CAN_ACT, noWay } from '../../../shared/model/voice-line.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { ModelRefused, type SocketFactory, type VoiceEngine } from '../realtime/engine.ts';
import { RefusedModels, newestThatOpens } from '../realtime/newest.ts';
import type { EngineCandidate } from './engine-choice.ts';
import { CODEX_LIVE_MODEL, codexHeaders, createLiveCall, LIVE_SESSIONS_URL, LiveCallError, liveInstructions, liveSession, LiveSideband, type LiveFetch, type LiveRoute } from './live-webrtc.ts';
import { LOGIN_NEEDS_SIGN_IN, NO_LIVE_VOICE, readLoginToken, type LoginToken } from './login-token.ts';
import type { Redialed } from './sideband-link.ts';
import { createSocketVoice } from './socket-voice.ts';

export interface EngineDeps {
  services: () => RuntimeServices;
  fetch: LiveFetch;
  connect: SocketFactory;
  /** The models refused lately, kept from call to call. */
  refused?: RefusedModels;
  /** Tests: the provider session of a socket engine instead of the adapter. */
  socketEngine?: (key: string, baseUrl: string | undefined) => VoiceEngine;
}

/** What one call's leg gives its engine. */
export interface EngineLegs {
  callId: string;
  conversationId: string;
  /** WebRTC engines: the playback cut of a stop. */
  cut?: (on: boolean) => void;
  /** Socket engines: where the voice's answer audio goes (PCM16 LE mono 24 kHz). */
  onAudio?: (pcm: Uint8Array) => void;
}

export interface LiveEngineDeps {
  fetch: LiveFetch;
  connect: SocketFactory;
  /** The leg's playback cut on a stop (live-webrtc.ts SidebandOptions.cut). */
  cut?: (on: boolean) => void;
  /** The sideband dropped and is attached again (live-webrtc.ts SidebandOptions.back). */
  back?: (info: Redialed) => void;
}

/** The sideband session of an opened call (calls.voiceEvents feeds it too). */
export type OpenedLive = { session: LiveVoiceSession & { feed(event: Record<string, unknown> | undefined): void }; answer: string };

/** Creates the call and its sideband; onRefused turns a refused creation into the engine's own sentence. */
export async function openLive(route: LiveRoute, config: LiveVoiceConfig, events: LiveVoiceEvents, offer: string | undefined, deps: LiveEngineDeps, signal: StopSignal | undefined, onRefused: (status: number, message: string) => Error, hangup?: (callId: string) => void): Promise<OpenedLive> {
  if (!offer) throw new WorkforceError('bad_request', 'A Live call needs the media leg\'s SDP offer.');
  if (signal?.aborted) throw new WorkforceError('conflict', 'The call ended before its voice opened.');
  const abort = new AbortController();
  const stop = () => abort.abort();
  signal?.addEventListener('abort', stop, { once: true });
  try {
    const created = await createLiveCall(route, offer, liveSession(route, config), deps.fetch, abort.signal).catch((error: unknown) => {
      if (error instanceof LiveCallError && error.status === 0 && !signal?.aborted) throw new WorkforceError('unavailable', noWay(route.engine), { details: PERSON_CAN_ACT, cause: error }); // no answer at all: not the login, the way there
      if (error instanceof LiveCallError) throw onRefused(error.status, error.message);
      throw error;
    });
    const session = new LiveSideband({ route, callId: created.callId, events, connect: deps.connect, cut: deps.cut, back: deps.back, instructions: liveInstructions(config), quiet: config.quiet, hangup: hangup ? () => hangup(created.callId) : undefined });
    if (signal?.aborted) { session.close(); throw new WorkforceError('conflict', 'The call ended before its voice opened.'); }
    return { session, answer: created.answer };
  } finally { signal?.removeEventListener('abort', stop); }
}

/** codex-live: GPT-Live on a ChatGPT plan login (HTTP 401/403 → LOGIN_NEEDS_SIGN_IN, 404 → NO_LIVE_VOICE; engine-choice.ts then takes the next engine). */
export class CodexLive implements LiveVoiceEngine {
  readonly id = 'codex-live' as const;
  private readonly account: Pick<Account, 'provider' | 'home'>;
  private readonly deps: LiveEngineDeps;
  private readonly readToken: (account: Pick<Account, 'provider' | 'home'>) => LoginToken;
  constructor(account: Pick<Account, 'provider' | 'home'>, deps: LiveEngineDeps, readToken = readLoginToken) { this.account = account; this.deps = deps; this.readToken = readToken; }

  async open(config: LiveVoiceConfig, events: LiveVoiceEvents, media: { offer?: string }, signal?: StopSignal): Promise<OpenedLive> {
    const login = this.readToken(this.account); // now, never kept beyond this call
    const route: LiveRoute = { engine: 'codex-live', dialect: 'codex', model: CODEX_LIVE_MODEL, headers: codexHeaders(login.token, login.accountId), secrets: [login.token, login.accountId] };
    return openLive(route, config, events, media.offer, this.deps, signal, (status, message) =>
      status === 401 || status === 403 ? new WorkforceError('unavailable', LOGIN_NEEDS_SIGN_IN, { details: PERSON_CAN_ACT })
        : status === 429 ? new WorkforceError('unavailable', 'The ChatGPT plan has no voice time left right now.', { details: PERSON_CAN_ACT })
          : status === 404 ? new WorkforceError('unavailable', NO_LIVE_VOICE, { details: PERSON_CAN_ACT, cause: new ModelRefused(message) })
            : new WorkforceError('unavailable', `ChatGPT Live didn't connect: ${message}`));
  }
}

/** The engine of `candidate` for one call; a provider key is read when the session opens. */
export function engineFor(candidate: EngineCandidate, deps: EngineDeps, legs: EngineLegs): LiveVoiceEngine {
  const id = candidate.offer.id;
  const account = candidate.account;
  if (!account) throw new WorkforceError('unavailable', 'No account serves this voice.');
  const live: LiveEngineDeps = { fetch: deps.fetch, connect: deps.connect, cut: legs.cut,
    back: (info) => { try { deps.services().log.info('call voice sideband back', { callId: legs.callId, engine: id, ...info }); } catch { /* no log */ } } };
  if (id === 'codex-live') return new CodexLive(account, live);
  const apiKey = async (): Promise<string> => {
    const key = (await deps.services().accounts.apiKey(account.id)) ?? '';
    if (!key) throw new WorkforceError('unavailable', `${id === 'gpt-live' ? 'GPT-Live' : 'Realtime voice'} needs the API key of ${account.label}.`);
    return key;
  };
  const refused = deps.refused ?? new RefusedModels(() => deps.services().clock.now());
  const newest = <T extends object>(open: (model: string) => Promise<T>) => newestThatOpens(candidate.models ?? [candidate.model], account.id, refused, open,
    (model) => { try { deps.services().log.warn('call voice model refused', { callId: legs.callId, engine: id, model }); } catch { /* no log */ } });
  if (id === 'gpt-live') {
    return { id, open: async (config, events, media, signal) => {
      const key = await apiKey();
      return newest((model) => {
        const route: LiveRoute = { engine: 'gpt-live', dialect: 'public', model, apiVideo: candidate.apiVideo, headers: { Authorization: `Bearer ${key}` }, secrets: [key] };
        const hangup = (callId: string) => { void deps.fetch(`${LIVE_SESSIONS_URL}/${encodeURIComponent(callId)}/hangup`, { method: 'POST', headers: route.headers, redirect: 'manual' }).catch(() => undefined); };
        return openLive(route, { ...config, model }, events, media.offer, live, signal, (status, message) => {
          const cause = status > 0 && status !== 401 ? new ModelRefused(message) : undefined; // 403 is also how a key without this one model is told
          return status === 401 || status === 403 ? new WorkforceError('unavailable', 'The OpenAI API key was refused for GPT-Live.', { details: PERSON_CAN_ACT, cause })
            : new WorkforceError('unavailable', `GPT-Live didn't connect: ${message}`, { cause });
        }, hangup);
      });
    } };
  }
  return {
    id,
    open: async (config, events, media, signal) => {
      const voice = createSocketVoice({ engine: id, account, key: await apiKey(), connect: deps.connect, onAudio: legs.onAudio, provider: deps.socketEngine });
      return newest((model) => voice.open({ ...config, model }, events, media, signal));
    },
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
