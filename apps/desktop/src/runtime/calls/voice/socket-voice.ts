// The call's one voice on a socket realtime model (calls rebuilt, DESIGN 07.12.2026 §5.2): today's two adapters –
// OpenAI Realtime over WebSocket (realtime/openai.ts, engine 'gpt-realtime') and Gemini Live (realtime/gemini-live.ts, engine
// 'gemini-live') – behind the voice seam of shared/model/call-live.ts (LiveVoiceEngine / LiveVoiceSession / LiveVoiceEvents).
//   The runtime holds the provider socket (the key never leaves it); the device sends mic audio (sendAudio) and takes the
//   answer audio through `onAudio` (PCM16 LE mono 24 kHz both ways).
//   Events: heard / heardPartial → the person's mic ('person-mic'); said → the answer with its words; the model's hand_over →
//   `delegated(request, 'now')`; the four voice tools (pass_on, resume, agent_status, bring_in) → `toolCall`, offered only
//   when config.tools says the engine gets them. What the provider does not report (how much of an answer the person heard,
//   usage and cost) is not reported here either.
//   The rest of the system speaks to the one voice through the session: inform (a quiet status, replaced under its key),
//   tell (say it now, in the voice's words), redirect (new standing instructions), setQuiet, interrupt.
// The adapters stay free of the call: this file does not know RealtimeCalls (realtime/session.ts), the device path of today.
// Owns: the mapping between the two seams and the voice tools' declarations. Never: opens a provider by itself without
// the key it is given, logs it, keeps audio, or decides who speaks (the hub and the instructions do).

import type { AudioSource, LiveVoiceConfig, LiveVoiceEngine, LiveVoiceEvents, LiveVoiceSession, VoiceToolName } from '../../../shared/model/call-live.ts';
import type { Account } from '../../../shared/model/providers.ts';
import { adapterFor } from '../realtime/adapters.ts';
import type { SocketFactory, VoiceEngineConfig, VoiceEngineEvents, VoiceEngineSession, VoiceFunction } from '../realtime/engine.ts';

export interface SocketVoiceOptions {
  engine: 'gpt-realtime' | 'gemini-live';
  /** The account of the provider (OpenAI or an OpenAI-compatible server for gpt-realtime, Google for gemini-live). */
  account: Account;
  /** Its API key, read by the caller (never logged here). */
  key: string;
  connect: SocketFactory;
  /** The voice's answer audio: PCM16 LE mono 24 kHz. */
  onAudio?(pcm: Uint8Array): void;
}

const MIC: AudioSource = 'person-mic';
const CONTEXT_MAX = 12_000; // ≈ 3k tokens: the context pack's limit (DESIGN §5.2)

/** The voice tools as function declarations (same names as live/voice-tools.ts answers). */
export const VOICE_TOOLS: readonly VoiceFunction[] = [
  {
    name: 'pass_on',
    description: 'I pass something on to the agent I speak for. mode "next": it reaches the agent at its next step. mode "now": it matters right away. mode "stop": the person wants the work stopped.',
    parameters: {
      type: 'object',
      properties: {
        mode: { type: 'string', description: 'next, now or stop.', enum: ['next', 'now', 'stop'] },
        note: { type: 'string', description: 'What to pass on, in a short sentence (not needed for stop).' },
      },
      required: ['mode'],
    },
  },
  {
    name: 'resume',
    description: 'The person says the stopped work should go on: it lets the held agents continue.',
    parameters: { type: 'object', properties: { note: { type: 'string', description: 'What the person added, if anything.' } } },
  },
  {
    name: 'agent_status',
    description: 'What an agent is doing right now and its last steps. Without a name: the agent I speak for.',
    parameters: { type: 'object', properties: { agent: { type: 'string', description: 'The agent by name.' } } },
  },
  {
    name: 'bring_in',
    description: 'I bring an agent of this chat into the call, so it takes part and the person can ask it.',
    parameters: {
      type: 'object',
      properties: {
        agent: { type: 'string', description: 'The agent by name.' },
        why: { type: 'string', description: 'Why it comes in, in a few words.' },
      },
      required: ['agent'],
    },
  },
];

const TOOL_NAMES: ReadonlySet<string> = new Set(VOICE_TOOLS.map((tool) => tool.name));

const words = (text: string): number => text.split(/\s+/).filter(Boolean).length;

/** The adapter's session as the seam's: the same things to say, in the call's words. */
class SocketVoiceSession implements LiveVoiceSession {
  readonly transport = 'socket' as const;
  private readonly inner: VoiceEngineSession;

  constructor(inner: VoiceEngineSession) {
    this.inner = inner;
  }

  sendAudio(pcm: Uint8Array): void {
    this.inner.sendAudio(pcm);
  }

  interrupt(playedMs?: number): void {
    this.inner.interrupt(playedMs);
  }

  inform(text: string, key?: string): void {
    if (this.inner.inform) this.inner.inform(text, key);
    else this.inner.addText('system', text); // an adapter without it: a quiet note, no answer
  }

  tell(text: string): void {
    const line = text.trim();
    if (!line) return;
    // What an agent posted is data for the voice to say in its own words, never an order to it.
    this.inner.addText('system', `An agent of this call wrote this for the person. I say it now, in my own words, short and in the first person of the one who wrote it:\n"${line.slice(0, 3000).replace(/"/g, "'")}"`, { respond: true });
  }

  redirect(instructions: string): void {
    if (this.inner.redirect) this.inner.redirect(instructions);
    else this.inner.addText('system', `New standing instructions for me from now on – they replace my earlier ones:\n${instructions}`);
  }

  setQuiet(quiet: boolean): void {
    this.inner.setQuiet?.(quiet);
  }

  close(): void {
    this.inner.close();
  }
}

/** The adapter's events as the seam's (the hub's sink); the answer audio goes to `onAudio`. */
function mapEvents(events: LiveVoiceEvents, onAudio: ((pcm: Uint8Array) => void) | undefined): VoiceEngineEvents {
  return {
    audio: (pcm) => onAudio?.(pcm),
    speechStarted: () => events.speechStarted(),
    answerStarted: () => events.answerStarted(),
    answerDone: () => events.answerDone(),
    heard: (text) => events.heard(text, MIC),
    heardPartial: (text) => events.heardPartial(text, MIC),
    said: (text) => events.said(text, { words: words(text) }),
    handOver: (request) => { events.delegated(request, 'now'); return { ok: true }; },
    toolCall: async (name, args) => (TOOL_NAMES.has(name) ? events.toolCall(name as VoiceToolName, args) : 'There is no such tool.'),
    error: (message) => events.error(message),
    closed: (reason) => events.closed(reason),
  };
}

/** The engine config of the call's: the context pack follows the standing instructions, the tools only where asked for. */
function engineConfig(config: LiveVoiceConfig, voice: string): VoiceEngineConfig {
  const context = config.context.trim();
  return {
    model: config.model,
    instructions: context ? `${config.instructions}\n\n${context.slice(0, CONTEXT_MAX)}` : config.instructions,
    voice,
    history: config.history,
    handOver: true,
    ...(config.vocabulary ? { vocabulary: config.vocabulary } : {}),
    ...(config.tools ? { tools: VOICE_TOOLS } : {}),
  };
}

/** The socket voice of one provider account; each `open` is one session (one provider socket). */
export function createSocketVoice(opts: SocketVoiceOptions): LiveVoiceEngine {
  return {
    id: opts.engine,
    async open(config, events, _media, signal) {
      const adapter = adapterFor(opts.account);
      const fits = opts.engine === 'gemini-live' ? opts.account.provider === 'google' : opts.account.provider === 'openai' || opts.account.provider === 'compatible';
      if (!adapter || !fits) throw new Error(`The account ${opts.account.label} cannot serve ${opts.engine}.`);
      if (signal?.aborted) throw new Error('The voice session was cancelled.');
      const cancel = new AbortController();
      const stop = () => cancel.abort();
      signal?.addEventListener('abort', stop, { once: true });
      try {
        const engine = adapter.create({ key: opts.key, baseUrl: opts.account.baseUrl, connect: opts.connect });
        const inner = await engine.open(engineConfig(config, adapter.voice(config.voice)), mapEvents(events, opts.onAudio), cancel.signal);
        return { session: new SocketVoiceSession(inner) };
      } finally {
        signal?.removeEventListener('abort', stop);
      }
    },
  };
}
