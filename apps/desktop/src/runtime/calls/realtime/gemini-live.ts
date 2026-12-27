// Gemini Live adapter of the VoiceEngine contract (engine.ts): one WebSocket per session to the Gemini API's
// BidiGenerateContent endpoint (<origin>/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent,
// origin from the Google account's base URL, else generativelanguage.googleapis.com) with the account's API key in the
// x-goog-api-key header, never in the URL. It is not OpenAI-compatible:
//   client  setup once the socket is open (model, AUDIO answers, a prebuilt voice, the system instruction with the
//           person's word list, the hand_over function, input and output transcription, historyConfig); realtimeInput.audio (PCM16
//           16 kHz, the device's 24 kHz resampled, pcm.ts); clientContent (the history at the start without a turn end;
//           chat text to tell, with a turn end, held while an answer runs, since client content cuts a running answer);
//           toolResponse (the hand-over's { ok }).
//   server  setupComplete (ready); serverContent: modelTurn audio parts (PCM16 24 kHz), inputTranscription and
//           outputTranscription chunks (joined: what the person said is reported once the model answers or the turn
//           ends, what the model said at turnComplete or interrupted), interrupted (the person talked over it:
//           speechStarted), turnComplete; toolCall (hand_over → events.handOver).
// Gemini has no client cancel or truncate: interrupt() drops the rest of the current answer's audio (the server's own
// voice detection cuts an answer when the person talks). The provider ends a session after about 15 minutes of audio;
// the call then goes on in the chat's voice conversation.
// inform = clientContent with turnComplete false (held while an answer runs; Gemini cannot delete a turn, so a key only drops
// an older still-held one and unchanged text is not sent twice); redirect and setQuiet cannot change the setup's system
// instruction mid-session, so they go as a clientContent note; partial transcripts come from inputTranscription;
// config.tools → functionDeclarations, answered through events.toolCall.
// Owns: this protocol mapping and safe error texts (open-socket.ts owns the open lifecycle and timeout). Never: logs or returns the key, a close reason or
// a provider body, keeps audio, or retries a failed session by itself.

import { VOICE_DEFAULTS } from '../../../shared/model/models-uses.ts';
import { KEY_REFUSED, openSocketSession, SocketAdapter } from './open-socket.ts';
import { ModelRefused, type SocketFactory, type VoiceEngine, type VoiceEngineConfig, type VoiceEngineEvents, type VoiceEngineSession, type VoiceFunction } from './engine.ts';
import { HAND_OVER_TOOL, QUIET_LINE } from './openai.ts';
import { Pcm24To16 } from './pcm.ts';

export const GEMINI_LIVE_MODEL = VOICE_DEFAULTS.google;
export const GEMINI_VOICE = 'Kore';
/** Since gemini-live-1 (tried 25.12.2026) a setup with historyConfig is refused and the history is taken without it; gemini-4-live and before need it. */
const NO_HISTORY_CONFIG = /^(models\/)?gemini-live-(?!2\.5-)/i;
const SILENCE_BYTES = 4_800; // 100 ms at 24 kHz
const LIVE_PATH = '/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

/** A Google account's base URL (its OpenAI-compatible endpoint) → the Live socket of the same origin. */
export function geminiLiveUrl(baseUrl: string | undefined): string {
  let origin = 'https://generativelanguage.googleapis.com';
  try { if (baseUrl?.trim()) origin = new URL(baseUrl).origin; } catch { /* the default host */ }
  return `${origin.replace(/^http/i, 'ws')}${LIVE_PATH}`;
}

/** hand_over as a Gemini function declaration (OpenAPI schema types). */
export const GEMINI_HAND_OVER = {
  name: HAND_OVER_TOOL.name,
  description: HAND_OVER_TOOL.description,
  parameters: {
    type: 'OBJECT',
    properties: { request: { type: 'STRING', description: HAND_OVER_TOOL.parameters.properties.request.description } },
    required: ['request'],
  },
} as const;

/** A function of the call voice as a Gemini declaration (OpenAPI schema types). */
export function geminiFunction(tool: VoiceFunction) {
  return {
    name: tool.name,
    description: tool.description,
    parameters: {
      type: 'OBJECT',
      properties: Object.fromEntries(Object.entries(tool.parameters.properties).map(([key, property]) => [key, { type: 'STRING', description: property.description, ...(property.enum ? { enum: [...property.enum] } : {}) }])),
      ...(tool.parameters.required?.length ? { required: [...tool.parameters.required] } : {}),
    },
  };
}

export interface GeminiLiveOptions {
  key: string;
  baseUrl?: string;
  connect: SocketFactory;
  timeoutMs?: number;
}

const bytes = (base64: string) => new Uint8Array(Buffer.from(base64, 'base64'));
const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' ? value as Record<string, unknown> : {});

export class GeminiLive implements VoiceEngine {
  readonly id = 'gemini-live';
  private readonly options: GeminiLiveOptions;

  constructor(options: GeminiLiveOptions) {
    this.options = options;
  }

  open(config: VoiceEngineConfig, events: VoiceEngineEvents, signal?: AbortSignal): Promise<VoiceEngineSession> {
    return openSocketSession({
      connect: () => this.options.connect(geminiLiveUrl(this.options.baseUrl), { 'x-goog-api-key': this.options.key }),
      make: (socket) => new GeminiSession(socket),
      events, signal, timeoutMs: this.options.timeoutMs,
      onOpen: (session) => session.setup(config),
      early(message, session) {
        if (message.setupComplete === undefined) return undefined; // a refused setup arrives as a close
        session.started(config);
        return true;
      },
      closedEarly: closeError,
    });
  }
}
class GeminiSession extends SocketAdapter implements VoiceEngineSession {
  private readonly down = new Pcm24To16();
  private answering = false;
  private cut = false; // interrupt(): the rest of this answer's audio is dropped
  private heardText = '';
  private saidText = '';
  private held: Array<{ role: 'user' | 'model'; text: string; respond: boolean; key?: string }> = []; // chat text while an answer runs
  private readonly informed = new Map<string, string>(); // key → the status text last sent or held under it
  private quiet = false;

  setup(config: VoiceEngineConfig): void {
    const words = config.vocabulary ? `\n\nNames and terms the person uses (I spell them like this): ${config.vocabulary.slice(0, 1000)}` : '';
    const declarations = [GEMINI_HAND_OVER, ...(config.tools ?? []).map(geminiFunction)];
    this.send({
      setup: {
        model: config.model.startsWith('models/') ? config.model : `models/${config.model}`,
        generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: config.voice || GEMINI_VOICE } } } },
        systemInstruction: { parts: [{ text: `${config.instructions}${words}` }] },
        ...(config.history.length && !NO_HISTORY_CONFIG.test(config.model) ? { historyConfig: { initialHistoryInClientContent: true } } : {}), // started() seeds it before the microphone
        tools: [{ functionDeclarations: declarations }],
        inputAudioTranscription: {},
        outputAudioTranscription: {},
      },
    });
  }

  /** setupComplete: the history as context (no turn end: nothing is answered). After one the model says nothing it is told until some sound arrived (tried
   *  25.12.2026), so a moment of silence goes with it: who joined muted hears the voice too. */
  started(config: VoiceEngineConfig): void {
    const turns = config.history.map((line) => ({ role: line.role === 'assistant' ? 'model' : 'user', parts: [{ text: line.text.slice(0, 4000) }] }));
    if (!turns.length) return;
    this.send({ clientContent: { turns, turnComplete: false } });
    this.sendAudio(new Uint8Array(SILENCE_BYTES));
  }

  sendAudio(pcm: Uint8Array): void {
    const audio = this.down.push(pcm);
    if (audio.byteLength) this.send({ realtimeInput: { audio: { data: Buffer.from(audio).toString('base64'), mimeType: 'audio/pcm;rate=16000' } } });
  }

  interrupt(): void {
    if (this.answering) this.cut = true;
  }

  addText(role: 'user' | 'assistant' | 'system', value: string, options: { respond?: boolean } = {}): void {
    if (!value.trim()) return;
    // Gemini has no system turn: a note of ours is a user turn, framed so it is not taken for the person's words.
    this.put({ role: role === 'assistant' ? 'model' : 'user', text: (role === 'system' ? `[Note for me – not said by the person] ${value}` : value).slice(0, 4000), respond: Boolean(options.respond) });
  }

  inform(value: string, key?: string): void {
    const text = value.trim();
    if (!text || (key && this.informed.get(key) === text)) return;
    if (key) { this.informed.set(key, text); this.held = this.held.filter((entry) => entry.key !== key); } // a held older one is dropped; a sent one stays
    this.put({ role: 'user', text: `[Status for me – not said by the person] ${text}`.slice(0, 4000), respond: false, ...(key ? { key } : {}) });
  }

  /** The setup's system instruction cannot change in a session: the new ones go in as a note that replaces the earlier ones. */
  redirect(instructions: string): void {
    this.put({ role: 'user', text: `[New standing instructions for me from now on – they replace my earlier ones]\n${instructions}${this.quiet ? `\n\n${QUIET_LINE}` : ''}`.slice(0, 4000), respond: false, key: 'redirect' });
  }

  setQuiet(quiet: boolean): void {
    if (quiet === this.quiet) return;
    this.quiet = quiet;
    this.put({ role: 'user', text: quiet ? `[From now on] ${QUIET_LINE}` : '[From now on] I speak as before: I answer when the person speaks.', respond: false, key: 'quiet' });
  }

  /** Client content now, or after the running answer (it would cut it); a keyed note replaces a held one of its key. */
  private put(entry: { role: 'user' | 'model'; text: string; respond: boolean; key?: string }): void {
    if (!this.answering) { this.content([entry]); return; }
    if (entry.key) this.held = this.held.filter((item) => item.key !== entry.key);
    this.held.push(entry);
  }

  handle(message: Record<string, unknown>): void {
    const content = record(message.serverContent);
    const heard = record(content.inputTranscription).text;
    if (typeof heard === 'string') {
      this.heardText += heard;
      const sofar = this.heardText.replace(/\s+/g, ' ').trim();
      if (sofar) this.events.heardPartial(sofar);
    }
    const parts = record(content.modelTurn).parts;
    if (Array.isArray(parts)) {
      this.flushHeard();
      if (!this.answering) { this.answering = true; this.cut = false; this.events.answerStarted(); }
      for (const part of parts) {
        const data = record(record(part).inlineData).data;
        if (typeof data === 'string' && data && !this.cut) this.events.audio(bytes(data));
      }
    }
    const said = record(content.outputTranscription).text;
    if (typeof said === 'string') { this.flushHeard(); this.saidText += said; }
    if (content.interrupted === true) { this.events.speechStarted(); this.endAnswer(); }
    if (content.turnComplete === true) { this.flushHeard(); this.endAnswer(); }
    if (message.toolCall) this.toolCall(record(message.toolCall));
  }

  private flushHeard(): void {
    const heard = this.heardText.replace(/\s+/g, ' ').trim();
    this.heardText = '';
    if (heard) this.events.heard(heard);
  }

  private endAnswer(): void {
    const said = this.saidText.replace(/\s+/g, ' ').trim();
    this.saidText = '';
    if (said) this.events.said(said);
    const was = this.answering;
    this.answering = false;
    this.cut = false;
    if (was) this.events.answerDone();
    if (this.held.length) this.content(this.held.splice(0));
  }

  private content(entries: Array<{ role: 'user' | 'model'; text: string; respond: boolean }>): void {
    this.send({ clientContent: { turns: entries.map((entry) => ({ role: entry.role, parts: [{ text: entry.text }] })), turnComplete: entries.some((entry) => entry.respond) } });
  }

  private toolCall(call: Record<string, unknown>): void {
    const calls = Array.isArray(call.functionCalls) ? call.functionCalls.map(record) : [];
    const responses: Array<Record<string, unknown>> = [];
    const pending: Array<Promise<Record<string, unknown>>> = []; // the call voice's own tools answer when their work is done
    for (const fn of calls) {
      if (typeof fn.id !== 'string') continue;
      const id = fn.id;
      const name = fn.name;
      if (name === HAND_OVER_TOOL.name) {
        const request = String(record(fn.args).request ?? '').trim();
        if (request) this.events.handOver(request.slice(0, 1000));
        responses.push({ id, name, response: { ok: Boolean(request) } });
      } else if (typeof name === 'string') {
        pending.push(Promise.resolve().then(() => this.events.toolCall(name, record(fn.args))).then((output) => String(output), () => 'The tool failed.').then((output) => ({ id, name, response: { output: output.slice(0, 4000) } })));
      } else responses.push({ id, name, response: { ok: false } });
    }
    if (!pending.length) { if (responses.length) this.send({ toolResponse: { functionResponses: responses } }); return; }
    void Promise.all(pending).then((answers) => this.send({ toolResponse: { functionResponses: [...responses, ...answers] } }));
  }
}

/** Why a session closed before setupComplete, as a safe sentence (never the provider's reason text): the key's fault, or else this model's (each has its own quota). */
function closeError(code: number, reason: string): Error {
  if (/api.?key/i.test(reason)) return new Error(KEY_REFUSED);
  if (/quota/i.test(reason)) return new ModelRefused('The Google key has used up its quota for Gemini Live for now.');
  return new ModelRefused(code === 1008 ? 'Gemini Live refused the session: check the API key and the model.' : code === 1007 ? 'Gemini Live refused the session setup.' : 'The realtime connection closed.');
}
