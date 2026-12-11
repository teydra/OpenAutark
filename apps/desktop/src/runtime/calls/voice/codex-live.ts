// Calls rebuilt (workspace DESIGN.md 07.12.2026 §5.2, package P4): the codex-live engine – GPT-Live on a ChatGPT plan
// through a Codex login (model gpt-live-1.1-codex). Not an official OpenAI way: it runs only on an account whose
// "Live voice with my ChatGPT plan" is on (Account.planVoice, on by default since 09.12.2026 – migration 134 – and the owner
// can switch it off), and every place that offers it says so.
// The login's access token is read at the moment the call is created (login-token.ts) and lives only in this call's route.
// HTTP 401/403 → LOGIN_NEEDS_SIGN_IN (engine-choice.ts then takes the next engine with one caption line).
// Owns: that engine. Never: refreshes the login, logs or returns the token, opens without the leg's offer.

import { WorkforceError } from '../../../shared/errors.ts';
import type { StopSignal } from '../../../shared/flow/pending.ts';
import type { LiveVoiceConfig, LiveVoiceEngine, LiveVoiceEvents, LiveVoiceSession } from '../../../shared/model/call-live.ts';
import type { Account } from '../../../shared/model/providers.ts';
import { PERSON_CAN_ACT } from '../../../shared/model/voice-line.ts';
import type { SocketFactory } from '../realtime/engine.ts';
import { CODEX_LIVE_MODEL, codexHeaders, createLiveCall, LiveCallError, liveInstructions, liveSession, LiveSideband, type LiveFetch, type LiveRoute } from './live-webrtc.ts';
import { LOGIN_NEEDS_SIGN_IN, readLoginToken, type LoginToken } from './login-token.ts';
import type { Redialed } from './sideband-link.ts';

export interface LiveEngineDeps {
  fetch: LiveFetch;
  connect: SocketFactory;
  /** Device relay instead of the runtime's sideband (NOTES-P4.md: only when the sideband fails). */
  relay?: (event: Record<string, unknown>) => void;
  /** The leg's playback cut on a stop (live-webrtc.ts SidebandOptions.cut). */
  cut?: (on: boolean) => void;
  /** The sideband dropped and is attached again (live-webrtc.ts SidebandOptions.back). */
  back?: (info: Redialed) => void;
}

/** The sideband session of an opened call, for the device relay (calls.voiceEvents feeds it). */
export type OpenedLive = { session: LiveVoiceSession & { feed(event: Record<string, unknown> | undefined): void }; answer: string };

/** Creates the call and its sideband; onRefused turns a failed creation into the engine's own sentence. */
export async function openLive(route: LiveRoute, config: LiveVoiceConfig, events: LiveVoiceEvents, offer: string | undefined, deps: LiveEngineDeps, signal: StopSignal | undefined, onRefused: (status: number, message: string) => Error, hangup?: (callId: string) => void): Promise<OpenedLive> {
  if (!offer) throw new WorkforceError('bad_request', 'A Live call needs the media leg\'s SDP offer.');
  if (signal?.aborted) throw new WorkforceError('conflict', 'The call ended before its voice opened.');
  const abort = new AbortController();
  const stop = () => abort.abort();
  signal?.addEventListener('abort', stop, { once: true });
  try {
    const created = await createLiveCall(route, offer, liveSession(route, config), deps.fetch, abort.signal).catch((error: unknown) => {
      if (error instanceof LiveCallError) throw onRefused(error.status, error.message);
      throw error;
    });
    const session = new LiveSideband({ route, callId: created.callId, events, connect: deps.connect, relay: deps.relay, cut: deps.cut, back: deps.back, instructions: liveInstructions(config), quiet: config.quiet, hangup: hangup ? () => hangup(created.callId) : undefined });
    if (signal?.aborted) { session.close(); throw new WorkforceError('conflict', 'The call ended before its voice opened.'); }
    return { session, answer: created.answer };
  } finally { signal?.removeEventListener('abort', stop); }
}

export class CodexLive implements LiveVoiceEngine {
  readonly id = 'codex-live' as const;
  private readonly account: Pick<Account, 'provider' | 'home'>;
  private readonly deps: LiveEngineDeps;
  private readonly readToken: (account: Pick<Account, 'provider' | 'home'>) => LoginToken;

  constructor(account: Pick<Account, 'provider' | 'home'>, deps: LiveEngineDeps, readToken = readLoginToken) {
    this.account = account;
    this.deps = deps;
    this.readToken = readToken;
  }

  async open(config: LiveVoiceConfig, events: LiveVoiceEvents, media: { offer?: string }, signal?: StopSignal): Promise<OpenedLive> {
    const login = this.readToken(this.account); // now, never kept beyond this call
    const route: LiveRoute = { engine: 'codex-live', dialect: 'codex', model: CODEX_LIVE_MODEL, headers: codexHeaders(login.token, login.accountId), secrets: [login.token, login.accountId] };
    return openLive(route, config, events, media.offer, this.deps, signal, (status, message) =>
      status === 401 || status === 403 ? new WorkforceError('unavailable', LOGIN_NEEDS_SIGN_IN, { details: PERSON_CAN_ACT })
        : status === 429 ? new WorkforceError('unavailable', 'The ChatGPT plan has no voice time left right now.', { details: PERSON_CAN_ACT })
          : new WorkforceError('unavailable', `ChatGPT Live didn't connect: ${message}`));
  }
}
