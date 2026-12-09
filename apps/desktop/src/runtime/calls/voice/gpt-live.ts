// Calls rebuilt (workspace DESIGN.md 07.12.2026 §5.2, package P4): the gpt-live engine – the official GPT-Live
// (gpt-live-1.1, api.openai.com/v1/live/sessions) on an OpenAI API key, WebRTC media on the leg, the sideband in the
// runtime (live-webrtc.ts, dialect 'public'). Paid at list price (~$0.05 per active minute, ~$0.02 standby, OpenAI's
// pricing 07.12.2026), so engine-choice.ts asks the cost lock before it offers it. The call ends with a hangup.
// Owns: that engine. Never: logs or returns the key.

import type { StopSignal } from '../../../shared/flow/pending.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { PERSON_CAN_ACT } from '../../../shared/model/voice-line.ts';
import type { LiveVoiceConfig, LiveVoiceEngine, LiveVoiceEvents } from '../../../shared/model/call-live.ts';
import { openLive, type LiveEngineDeps, type OpenedLive } from './codex-live.ts';
import { GPT_LIVE_MODEL, LIVE_SESSIONS_URL, type LiveRoute } from './live-webrtc.ts';

/** List price per active minute (OpenAI pricing page, read 07.12.2026). */
export const GPT_LIVE_USD_PER_MIN = 0.05;
/** gpt-live: the official GPT-Live (gpt-live-1.1) on an OpenAI API key – paid at list price, so the cost lock decides first. */
export class GptLive implements LiveVoiceEngine {
  readonly id = 'gpt-live' as const;
  private readonly key: () => string;
  private readonly deps: LiveEngineDeps;

  /** `key`: reads the account's API key at call creation (accounts.apiKey). */
  constructor(key: () => string, deps: LiveEngineDeps) {
    this.key = key;
    this.deps = deps;
  }

  async open(config: LiveVoiceConfig, events: LiveVoiceEvents, media: { offer?: string }, signal?: StopSignal): Promise<OpenedLive> {
    const key = this.key();
    const route: LiveRoute = { engine: 'gpt-live', dialect: 'public', model: GPT_LIVE_MODEL, headers: { Authorization: `Bearer ${key}` }, secrets: [key] };
    const hangup = (callId: string) => { void this.deps.fetch(`${LIVE_SESSIONS_URL}/${encodeURIComponent(callId)}/hangup`, { method: 'POST', headers: route.headers, redirect: 'manual' }).catch(() => undefined); };
    return openLive(route, config, events, media.offer, this.deps, signal, (status, message) =>
      status === 401 || status === 403 ? new WorkforceError('unavailable', 'The OpenAI API key was refused for GPT-Live.', { details: PERSON_CAN_ACT })
        : new WorkforceError('unavailable', `GPT-Live didn't connect: ${message}`), hangup);
  }
}
