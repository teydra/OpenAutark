// OpenAI Realtime adapter of the VoiceEngine contract (engine.ts), GA shape: one WebSocket per session to
// `<base>/realtime?model=…` with the account's API key in the Authorization header (the key stays in the
// runtime) – OpenAI itself or an OpenAI-compatible server. The session asks for PCM16 24 kHz in and out,
// server-side turn detection that cuts an answer when the person talks (interrupt_response), input
// transcription (the chat keeps what the person said) and one function `hand_over` for
// work that needs the agent's tools (its output is { ok }, false when the model named no request).
// Server events accept both GA and beta names (response.output_audio.delta / response.audio.delta, etc.).
// Turn order (the provider's): response.created → audio deltas / function_call_arguments.done → response.done.
// A new response.create is sent only once no response is active (after response.done): a hand-over's
// follow-up answer and a chat line to tell wait for it. The last answer item stays known until the next
// answer starts, so the device's "heard up to n ms" truncates it even after server VAD already cut it.
// The transcription runs beside the answer, so completed may come before or after any of its events (OpenAI's reference):
// input_audio_buffer.committed names the utterance's item before both, and heard says when its answer has begun already.
// While running: inform = a `system` item without response.create (the item sent before under the same key is deleted
// first, so a status line replaces the old one); redirect = session.update with new instructions; setQuiet = turn_detection
// create_response false plus "Speak only when addressed" (answers then come from addText respond); partial transcripts =
// input_audio_transcription.delta summed per item → events.heardPartial; config.tools resolve via events.toolCall.
// config.speakers (Owner 20.12.2026: the live model itself says who speaks): per heard turn one out-of-band text response
// (conversation 'none', metadata.purpose 'speaker', event_id SPEAKER_EVENT…) on the last turns' audio → events.speaker; it
// runs beside the voice's answer and never counts as one (no answering/requested, no audio, no tool call).
// Owns: this protocol mapping and safe error texts (open-socket.ts owns the open lifecycle and timeout). Never: logs or returns the key or a
// provider error body (only its code/type), keeps audio, or retries a failed session by itself.

import { VOICE_DEFAULTS } from '../../../shared/model/models-uses.ts';
import { cleanSpeakerName, parseSpeakerAnswer } from '../../../shared/voice/speaker.ts';
import { openSocketSession, SocketAdapter } from './open-socket.ts';
import type { SocketFactory, VoiceEngine, VoiceEngineConfig, VoiceEngineEvents, VoiceEngineSession, VoiceFunction } from './engine.ts';

export const DEFAULT_REALTIME_MODEL = VOICE_DEFAULTS.openai;
export const DEFAULT_REALTIME_VOICE = 'marin';
export const TRANSCRIBE_MODEL = 'gpt-4o-mini-transcribe';

export const HAND_OVER_TOOL = {
  type: 'function',
  name: 'hand_over',
  description: 'I hand a request that needs real work (files, web, tasks, apps, the computer, anything beyond talking) to my full turn, which does it and reports in the chat. When it answers ok, I tell the person I handed it over; when it answers ok false, nothing was handed over and I say so.',
  parameters: {
    type: 'object',
    properties: { request: { type: 'string', description: 'What the person asked for, in a short sentence.' } },
    required: ['request'],
  },
} as const;

/** The instruction line of a quiet voice (setQuiet). */
export const QUIET_LINE = 'Speak only when addressed: I listen and stay silent unless I am asked something directly or told to say something.';

/** A speaker ask's event_id prefix: its error is a missing label, never the call's. */
export const SPEAKER_EVENT = 'evt_spk_';
const SPEAKER_FAILS = 3; // asks that failed in a row: the session stops asking
const SPEAKER_SAMPLES = 6; // earlier turns an ask compares the voice with (audio input tokens per ask)

const functionTool = (tool: VoiceFunction) => ({ type: 'function', name: tool.name, description: tool.description, parameters: tool.parameters });

/** `https://api.openai.com/v1` →`wss://api.openai.com/v1/realtime?model=…`. */
export function realtimeUrl(baseUrl: string | undefined, model: string): string {
  const base = (baseUrl?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, '').replace(/^http/i, 'ws');
  return `${base}/realtime?model=${encodeURIComponent(model)}`;
}

export interface OpenAiRealtimeOptions {
  key: string;
  baseUrl?: string;
  connect: SocketFactory;
  timeoutMs?: number;
}

const bytes = (base64: string) => new Uint8Array(Buffer.from(base64, 'base64'));

export class OpenAiRealtime implements VoiceEngine {
  readonly id = 'openai-realtime';
  private readonly options: OpenAiRealtimeOptions;

  constructor(options: OpenAiRealtimeOptions) {
    this.options = options;
  }

  open(config: VoiceEngineConfig, events: VoiceEngineEvents, signal?: AbortSignal): Promise<VoiceEngineSession> {
    return openSocketSession({
      connect: () => this.options.connect(realtimeUrl(this.options.baseUrl, config.model), { Authorization: `Bearer ${this.options.key}` }),
      make: (socket) => new OpenAiSession(socket),
      events, signal, timeoutMs: this.options.timeoutMs,
      early(event, session) {
        if (event.type === 'session.created') { session.configure(config); return true; }
        return event.type === 'error' ? errorText(event) : undefined;
      },
      closedEarly: (code) => (code === 1008 || code === 4001 ? 'The realtime model refused the API key.' : 'The realtime connection closed.'),
    });
  }
}
class OpenAiSession extends SocketAdapter implements VoiceEngineSession {
  private answering = false; // a response is active (response.created … response.done)
  private requested = false; // response.create sent, response.created not yet seen
  private respondAfter = false; // a response.create waits for the active response's end
  private vadCut = false; // server VAD cancelled the active response (speech_started while answering)
  private item: { id: string; bytes: number } | undefined; // the last answer item with audio (truncated on interrupt)
  private instructions = ''; // the standing instructions (redirect replaces them)
  private quiet = false; // setQuiet: no automatic answer to the person's speech
  private informs = 0;
  private readonly informed = new Map<string, { id: string; text: string }>(); // key → its latest status item
  private readonly partials = new Map<string, string>(); // input item → what the person said in it so far
  private answers = 0; // the voice's answers begun
  private readonly committed = new Map<string, number>(); // input item without its transcript yet → the answer that took it up (0: none yet)
  // config.speakers: an out-of-band text response per heard turn names its speaker (Owner 20.12.2026, no other model)
  private speakers = false;
  private participants = ''; // who is in the call (config.participants; a 'participants' inform replaces it)
  private asks = 0;
  private speakerFails = 0;
  private readonly turns: Array<{ item: string; label?: string }> = []; // the heard turns, newest last, with their labels
  private readonly asking = new Map<string, { item: string; heard: string }>(); // ask number → its turn
  private readonly oob = new Set<string>(); // response ids of the speaker asks: no answer of the voice

  configure(config: VoiceEngineConfig): void {
    const transcription = { model: TRANSCRIBE_MODEL, ...(config.vocabulary ? { prompt: config.vocabulary } : {}) };
    this.instructions = config.instructions;
    this.speakers = config.speakers === true;
    this.participants = config.participants ?? '';
    this.send({
      type: 'session.update',
      session: {
        type: 'realtime',
        model: config.model,
        instructions: config.instructions,
        output_modalities: ['audio'],
        audio: {
          input: { format: { type: 'audio/pcm', rate: 24_000 }, transcription, turn_detection: { type: 'server_vad', create_response: true, interrupt_response: true } },
          output: { format: { type: 'audio/pcm', rate: 24_000 }, voice: config.voice || DEFAULT_REALTIME_VOICE, ...(config.speed !== undefined ? { speed: Math.max(0.25, Math.min(1.5, config.speed)) } : {}) },
        },
        tools: [HAND_OVER_TOOL, ...(config.tools ?? []).map(functionTool)],
        tool_choice: 'auto',
      },
    });
    for (const line of config.history) this.item_(line.role, line.text);
  }

  inform(value: string, key?: string): void {
    const text = value.trim();
    if (!text) return;
    const earlier = key ? this.informed.get(key) : undefined;
    if (earlier?.text === text) return; // the same status again
    if (earlier) this.send({ type: 'conversation.item.delete', item_id: earlier.id });
    const id = `item_inf_${++this.informs}`; // the provider's own id shape ("item_…"), unique within this session
    if (key) this.informed.set(key, { id, text });
    this.item_('system', text, id);
  }

  redirect(instructions: string): void {
    this.instructions = instructions;
    this.update(false);
  }

  setQuiet(quiet: boolean): void {
    if (quiet === this.quiet) return;
    this.quiet = quiet;
    this.update(true);
  }

  /** session.update with the standing instructions (and the quiet line), and – when the quiet state changed – turn detection. */
  private update(turns: boolean): void {
    this.send({
      type: 'session.update',
      session: {
        type: 'realtime',
        instructions: this.quiet ? `${this.instructions}\n\n${QUIET_LINE}` : this.instructions,
        ...(turns ? { audio: { input: { turn_detection: { type: 'server_vad', create_response: !this.quiet, interrupt_response: true } } } } : {}),
      },
    });
  }

  sendAudio(pcm: Uint8Array): void {
    if (pcm.byteLength) this.send({ type: 'input_audio_buffer.append', audio: Buffer.from(pcm).toString('base64') });
  }

  interrupt(playedMs?: number): void {
    if (this.answering && !this.vadCut) { this.send({ type: 'response.cancel' }); this.vadCut = true; }
    const item = this.item;
    if (!item || playedMs === undefined) return;
    this.item = undefined; // truncated once
    const audioMs = Math.floor(item.bytes / 48); // PCM16 mono 24 kHz: 48 bytes per millisecond
    this.send({ type: 'conversation.item.truncate', item_id: item.id, content_index: 0, audio_end_ms: Math.max(0, Math.min(Math.round(playedMs), audioMs)) });
  }

  addText(role: 'user' | 'assistant' | 'system', value: string, options: { respond?: boolean } = {}): void {
    if (!value.trim()) return;
    this.item_(role, value);
    if (options.respond) this.respond();
  }

  handle(event: Record<string, unknown>): void {
    switch (event.type) {
      case 'input_audio_buffer.speech_started':
        if (this.answering) this.vadCut = true; // interrupt_response: the server cancels it itself
        this.events.speechStarted();
        break;
      case 'input_audio_buffer.committed': // the person's utterance is whole: its answer and its transcript follow, in any order
        if (typeof event.item_id !== 'string') break;
        this.committed.set(event.item_id, 0);
        if (this.committed.size > 8) this.committed.delete(this.committed.keys().next().value as string); // one whose transcript never came
        break;
      case 'conversation.item.input_audio_transcription.delta':
        this.partial(event);
        break;
      case 'conversation.item.input_audio_transcription.completed':
        if (typeof event.item_id === 'string') this.partials.delete(event.item_id);
        if (typeof event.transcript === 'string' && event.transcript.trim()) {
          this.events.heard(event.transcript.trim(), this.answered(event.item_id));
          if (typeof event.item_id === 'string') this.askSpeaker(event.item_id, event.transcript.trim());
        }
        break;
      case 'response.created':
        if (this.speakerResponse(event, false)) break;
        this.answering = true;
        this.requested = false;
        this.vadCut = false;
        this.item = undefined; // a new answer: the earlier one is no longer truncated
        this.answers++;
        for (const [id, answer] of this.committed) if (!answer) this.committed.set(id, this.answers);
        this.events.answerStarted();
        break;
      case 'response.output_audio.delta':
      case 'response.audio.delta':
        if (typeof event.response_id === 'string' && this.oob.has(event.response_id)) break;
        if (typeof event.delta === 'string' && event.delta) {
          const pcm = bytes(event.delta);
          if (typeof event.item_id === 'string') this.item = this.item?.id === event.item_id ? { id: event.item_id, bytes: this.item.bytes + pcm.byteLength } : { id: event.item_id, bytes: pcm.byteLength };
          this.events.audio(pcm);
        }
        break;
      case 'response.output_audio_transcript.done':
      case 'response.audio_transcript.done':
        if (typeof event.response_id === 'string' && this.oob.has(event.response_id)) break;
        if (typeof event.transcript === 'string' && event.transcript.trim()) this.events.said(event.transcript.trim());
        break;
      case 'response.function_call_arguments.done':
        if (typeof event.response_id === 'string' && this.oob.has(event.response_id)) break;
        this.functionCall(event);
        break;
      case 'response.done':
        if (this.speakerResponse(event, true)) break;
        this.answering = false;
        this.vadCut = false;
        this.events.answerDone();
        if (this.respondAfter) { this.respondAfter = false; this.respond(); }
        break;
      case 'error': {
        const eventId = (event.error as { event_id?: unknown } | undefined)?.event_id;
        if (typeof eventId === 'string' && eventId.startsWith(SPEAKER_EVENT)) { this.speakerFailed(); break; } // a label less, the call goes on
        this.requested = false; // a refused response.create must not block later ones
        this.events.error(errorText(event));
        break;
      }
      default:
        break;
    }
  }

  /** How many answers back this utterance was taken up (1: by the newest); undefined while none has, or it is not known. */
  private answered(item: unknown): number | undefined {
    const answer = typeof item === 'string' ? this.committed.get(item) : undefined;
    this.committed.delete(String(item));
    return answer ? this.answers - answer + 1 : undefined;
  }

  /** The person's words so far in an utterance still running (the deltas of one input item, summed). */
  private partial(event: Record<string, unknown>): void {
    if (typeof event.delta !== 'string' || !event.delta) return;
    const id = typeof event.item_id === 'string' ? event.item_id : '';
    const sofar = `${this.partials.get(id) ?? ''}${event.delta}`;
    this.partials.set(id, sofar);
    if (this.partials.size > 8) this.partials.delete(this.partials.keys().next().value as string); // an utterance that never completed
    if (sofar.trim()) this.events.heardPartial(sofar.trim());
  }

  private functionCall(event: Record<string, unknown>): void {
    if (typeof event.call_id !== 'string') return;
    if (event.name === HAND_OVER_TOOL.name) { this.handOver(event.call_id, event); return; }
    if (typeof event.name !== 'string') return;
    const callId = event.call_id;
    const name = event.name;
    let args: Record<string, unknown> = {};
    try { const parsed: unknown = JSON.parse(String(event.arguments ?? '{}')); if (parsed && typeof parsed === 'object') args = parsed as Record<string, unknown>; } catch { args = {}; }
    if (name === 'rename_speaker' && typeof args.placeholder === 'string' && typeof args.name === 'string') this.relabel(args.placeholder, cleanSpeakerName(args.name)); // the next asks hear the name
    // The tool answers when its work is done (a status waits for the digest); the model reads the text.
    void Promise.resolve().then(() => this.events.toolCall(name, args)).then((output) => String(output), () => 'The tool failed.').then((output) => {
      this.send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: callId, output: output.slice(0, 4000) } });
      this.respond();
    });
  }

  private handOver(callId: string, event: Record<string, unknown>): void {
    let request = '';
    try { request = String((JSON.parse(String(event.arguments ?? '{}')) as { request?: unknown }).request ?? '').trim(); } catch { request = ''; }
    if (request) this.events.handOver(request.slice(0, 1000));
    this.send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: callId, output: JSON.stringify({ ok: Boolean(request) }) } });
    this.respond(); // the spoken "on it" – after this response's response.done
  }

  /**
   * Who said the turn just heard: an out-of-band text response (conversation 'none' – nothing joins the conversation, the
   * voice's own answer runs on beside it). Its input: the last heard turns, each with the label it got, then this turn – so
   * the model compares the voices and keeps a voice's label; the participants' names come with its instructions.
   */
  private askSpeaker(item: string, heard: string): void {
    if (!this.speakers || this.speakerFails >= SPEAKER_FAILS) return;
    const n = String(++this.asks);
    this.asking.set(n, { item, heard });
    if (this.asking.size > 8) this.asking.delete(this.asking.keys().next().value as string);
    const input: Array<Record<string, unknown>> = [];
    for (const turn of this.turns.slice(-SPEAKER_SAMPLES)) {
      input.push({ type: 'item_reference', id: turn.item });
      if (turn.label) input.push({ type: 'message', role: 'system', content: [{ type: 'input_text', text: `(That turn was ${turn.label}.)` }] });
    }
    input.push({ type: 'item_reference', id: item });
    this.turns.push({ item });
    if (this.turns.length > 12) this.turns.shift();
    const labels = [...new Set(this.turns.map((turn) => turn.label).filter((label): label is string => Boolean(label)))];
    this.send({
      type: 'response.create',
      event_id: `${SPEAKER_EVENT}${n}`,
      response: {
        conversation: 'none', output_modalities: ['text'], metadata: { purpose: 'speaker', ask: n },
        instructions: speakerAsk(heard, labels, this.informed.get('participants')?.text ?? this.participants), input, tools: [], tool_choice: 'none', max_output_tokens: 60,
      },
    });
  }

  /** A speaker ask's response.created / response.done: never the voice's answer. Returns whether it was one. */
  private speakerResponse(event: Record<string, unknown>, done: boolean): boolean {
    const response = (event.response ?? {}) as { id?: unknown; status?: unknown; metadata?: { purpose?: unknown; ask?: unknown } | null; output?: unknown };
    const id = typeof response.id === 'string' ? response.id : '';
    if (response.metadata?.purpose !== 'speaker' && !(id && this.oob.has(id))) return false;
    if (!done) { if (id) this.oob.add(id); return true; }
    if (id) this.oob.delete(id);
    const ask = typeof response.metadata?.ask === 'string' ? this.asking.get(response.metadata.ask) : undefined;
    if (response.status === 'failed') { this.speakerFails++; return true; }
    if (!ask || response.status !== 'completed') return true; // cancelled or incomplete: this turn stays unlabelled
    const answer = parseSpeakerAnswer(outputText(response.output));
    if (!answer) return true;
    this.speakerFails = 0;
    if (answer.was) this.relabel(answer.was, answer.speaker);
    const turn = this.turns.find((one) => one.item === ask.item);
    if (turn) turn.label = answer.speaker;
    this.events.speaker?.(answer.speaker, ask.heard, answer.was);
    return true;
  }

  private speakerFailed(): void {
    this.speakerFails++;
  }

  /** A placeholder turned out to be a name: the turns it labelled carry the name from now on. */
  private relabel(placeholder: string, name: string): void {
    if (!name) return;
    const from = placeholder.trim().toLowerCase();
    for (const turn of this.turns) if (turn.label?.toLowerCase() === from) turn.label = name;
  }

  /** Asks for an answer now, or once the active one is done (one active response at a time). */
  private respond(): void {
    if (this.answering || this.requested) { this.respondAfter = true; return; }
    this.requested = true;
    this.send({ type: 'response.create' });
  }

  private item_(role: 'user' | 'assistant' | 'system', value: string, id?: string): void {
    const type = role === 'assistant' ? 'output_text' : 'input_text';
    this.send({ type: 'conversation.item.create', item: { type: 'message', ...(id ? { id } : {}), role, content: [{ type, text: value.slice(0, 4000) }] } });
  }
}

/**
 * What a speaker ask is told (instead of the session's instructions, for that response only): the labels so far, the
 * participants, and the one answer shape parseSpeakerAnswer reads. Its answer is text that nobody hears.
 */
export function speakerAsk(heard: string, labels: readonly string[], participants?: string): string {
  return [
    'I answer in text only; nobody hears this answer and it joins no conversation.',
    `Task: who said the last of the turns given – the one heard as: "${heard.replace(/\s+/g, ' ').slice(0, 500)}".`,
    'I tell the voices apart by how they sound; the earlier turns say whose they were. The same voice keeps its label.',
    'I use a person\'s name only when I know it is theirs: they said it, someone addressed them by it, or they are the only person in the call. Otherwise the voice is "Speaker 1", "Speaker 2" … – a new number only for a voice not heard before.',
    labels.length ? `Labels so far: ${labels.join(', ')}.` : 'No labels so far: the first voice is "Speaker 1" unless its name is known.',
    participants?.trim() ? participants.trim().slice(0, 1_500) : '',
    'When a voice labelled "Speaker N" turns out to have a name, I answer {"speaker":"Name","was":"Speaker N"}; otherwise {"speaker":"Label"}. JSON only, nothing else.',
  ].filter(Boolean).join('\n');
}

/** The text of a response.done's output items (text parts, or a transcript). */
function outputText(output: unknown): string {
  if (!Array.isArray(output)) return '';
  const parts: string[] = [];
  for (const item of output as Array<{ content?: unknown }>) {
    if (!Array.isArray(item?.content)) continue;
    for (const part of item.content as Array<{ text?: unknown; transcript?: unknown }>) {
      if (typeof part?.text === 'string') parts.push(part.text);
      else if (typeof part?.transcript === 'string') parts.push(part.transcript);
    }
  }
  return parts.join('\n');
}

/** The provider's error as a safe sentence: its code or type only, never its body. */
function errorText(event: Record<string, unknown>): string {
  const error = (event.error ?? {}) as { code?: unknown; type?: unknown };
  const code = typeof error.code === 'string' ? error.code : typeof error.type === 'string' ? error.type : '';
  if (/invalid_api_key|authentication/i.test(code)) return 'The realtime model refused the API key.';
  if (/model_not_found|not_found/i.test(code)) return 'This realtime model is not available for the account.';
  if (/rate_limit|quota/i.test(code)) return 'The realtime model is rate limited right now.';
  return code ? `The realtime model reported an error (${code.replace(/[^a-z0-9_.-]/gi, '').slice(0, 60)}).` : 'The realtime model reported an error.';
}
