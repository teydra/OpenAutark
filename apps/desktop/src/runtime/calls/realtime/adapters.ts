// Which accounts can serve a realtime voice session and with which adapter of the VoiceEngine contract (engine.ts):
//   openai, compatible – OpenAI Realtime (openai.ts); an OpenAI key was tried with VOICE_DEFAULTS.openai, a compatible
//                        server needs a listed or chosen model
//   google             – Gemini Live (gemini-live.ts); tried with VOICE_DEFAULTS.google
// Each adapter names its connection, which says what of an account's listed models it can open and which is the newest
// (shared/model/live-newest.ts), and maps the agent's voice to one the provider knows. setup.ts picks account and models.
// Owns: that list and those rules. Never: reads keys (session.ts passes the key it read), or opens a socket by itself.

import type { Account } from '../../../shared/model/providers.ts';
import type { LiveConnection } from '../../../shared/model/live-newest.ts';
import { speakAs } from '../../../shared/model/voice-catalog.ts';
import type { SocketFactory, VoiceEngine } from './engine.ts';
import { GEMINI_LIVE_MODEL, GEMINI_VOICE, GeminiLive } from './gemini-live.ts';
import { DEFAULT_REALTIME_MODEL, DEFAULT_REALTIME_VOICE, OpenAiRealtime } from './openai.ts';

export interface RealtimeAdapter {
  /** The way it opens a session. */
  connection: LiveConnection;
  /** The model this code was tried with: a session takes it when the account lists none, or none newer opens; undefined = a listed or chosen model is needed. */
  tested?: string;
  /** The provider voice for the agent's voice name. */
  voice(name: string | undefined): string;
  create(options: { key: string; baseUrl: string | undefined; connect: SocketFactory }): VoiceEngine;
}

const OPENAI_SHAPED: RealtimeAdapter = {
  connection: 'openai-realtime',
  voice: (name) => speakAs('openai', name, { fallback: DEFAULT_REALTIME_VOICE }),
  create: ({ key, baseUrl, connect }) => new OpenAiRealtime({ key, baseUrl, connect }),
};

const GEMINI: RealtimeAdapter = {
  connection: 'google-bidi',
  tested: GEMINI_LIVE_MODEL,
  voice: (name) => speakAs('google', name, { fallback: GEMINI_VOICE }),
  create: ({ key, baseUrl, connect }) => new GeminiLive({ key, baseUrl, connect }),
};

/** The adapter that serves an account of this provider, if any. */
export function adapterFor(account: Pick<Account, 'provider'>): RealtimeAdapter | undefined {
  if (account.provider === 'openai') return { ...OPENAI_SHAPED, tested: DEFAULT_REALTIME_MODEL };
  if (account.provider === 'compatible') return OPENAI_SHAPED;
  return account.provider === 'google' ? GEMINI : undefined;
}
