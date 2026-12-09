// Calls rebuilt (workspace DESIGN.md 07.12.2026 §5.2, package P4): what codex-live and gpt-live share – the call's creation
// from the media leg's SDP offer (the runtime posts it with its own credential; the leg never sees one) and the sideband,
// a WebSocket the runtime holds beside the media: everything the voice hears and says arrives there as transcripts, a
// delegation there becomes `delegated`, and inform / tell / redirect / setQuiet go out there as Live's context and
// instruction events. Decision (NOTES-P4.md §1, tested 07.12.2026 with the login): the sideband works for the ChatGPT
// login too, so the runtime holds it in both routes; the device relay (calls.voiceEvents) feeds the same parser.
// Two dialects of one protocol: 'codex' (chatgpt.com codex/realtime/calls; events session.context.append, turn.*,
// delegation.created) and 'public' (api.openai.com/v1/live/sessions; session.thinking/commentary/instructions.append,
// session.*_transcript.delta, session.delegation.created) – the parser takes both names wherever they differ.
// Owns: call creation, the sideband and the event mapping. Never: reads a token itself (the route gets it from
// login-token.ts or the account's key), logs one, or sends one anywhere but OpenAI.

import { randomUUID } from 'node:crypto';
import type { LiveVoiceConfig, LiveVoiceEvents, LiveVoiceSession, VoiceEngineId } from '../../../shared/model/call-live.ts';
import type { EngineSocket, SocketFactory } from '../realtime/engine.ts';
import { LastWords, later, type Later } from './last-words.ts';
import { redactSecrets } from './login-token.ts';

export type LiveDialect = 'codex' | 'public';

/** The part of fetch call creation uses (a fake in tests). */
export type LiveFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string; redirect?: 'manual' | 'error'; signal?: AbortSignal }) => Promise<{ status: number; headers: { get(name: string): string | null }; text(): Promise<string> }>;

/** One route to a Live call: where it is created and how its sideband is reached. */
export interface LiveRoute {
  engine: Extract<VoiceEngineId, 'codex-live' | 'gpt-live'>;
  dialect: LiveDialect;
  model: string;
  /** Bearer and account headers (never logged). */
  headers: Record<string, string>;
  /** Every secret in `headers`, for redaction. */
  secrets: string[];
}

export const CODEX_LIVE_MODEL = 'gpt-live-1.1-codex';
export const GPT_LIVE_MODEL = 'gpt-live-1.1';
export const CODEX_CALLS_URL = 'https://chatgpt.com/backend-api/codex/realtime/calls?intent=quicksilver&architecture=avas';
export const LIVE_SESSIONS_URL = 'https://api.openai.com/v1/live/sessions';
/** Live's voices (the agent's voice name when it is one of them, else the first – cove, tested 07.12.2026). */
export const LIVE_VOICES = ['cove', 'marin', 'cedar', 'alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer', 'verse'];
/** Context chunks Live takes per event (codex: tested 500 bytes). */
export const LIVE_CHUNK_BYTES = 500;
const HISTORY_CHARS = 6_000;
const SIDEBAND_TRIES = 5;
const SIDEBAND_WINDOW_MS = 15_000;

/** The headers of a codex-live route for this login. */
export function codexHeaders(token: string, accountId: string): Record<string, string> {
  return { Authorization: `Bearer ${token}`, 'chatgpt-account-id': accountId, 'OpenAI-Alpha': 'quicksilver=v2' };
}

/** The voice Live knows for the agent's voice name. */
export function liveVoice(name: string | undefined): string {
  const known = name?.trim().toLowerCase();
  return known && LIVE_VOICES.includes(known) ? known : LIVE_VOICES[0];
}

/** The standing text a Live session starts with: instructions, the context pack, recent chat lines (newest kept). */
export function liveInstructions(config: LiveVoiceConfig): string {
  const parts = [config.instructions.trim()];
  if (config.context.trim()) parts.push(`## Context\n${config.context.trim()}`);
  if (config.vocabulary?.trim()) parts.push(`## Words and names to spell this way\n${config.vocabulary.trim()}`);
  if (config.history.length) {
    let lines = config.history.map((line) => `${line.role === 'user' ? 'Person' : 'You'}: ${line.text.replace(/\s+/g, ' ').trim()}`);
    while (lines.length > 1 && lines.join('\n').length > HISTORY_CHARS) lines = lines.slice(1);
    parts.push(`## The chat so far (oldest first)\n${lines.join('\n').slice(-HISTORY_CHARS)}`);
  }
  if (config.quiet) parts.push(QUIET_RULE);
  if (config.language) parts.push(`Speak ${config.language} unless the person speaks another language.`);
  return parts.join('\n\n');
}

const QUIET_RULE = 'Quiet mode: listen. Answer only when someone speaks to you by name or asks you directly; otherwise stay silent.';

/** The session object of a create call. */
export function liveSession(route: Pick<LiveRoute, 'model' | 'dialect'>, config: LiveVoiceConfig): Record<string, unknown> {
  const instructions = liveInstructions(config); // ChatGPT's route ignores that field (08.12.2026, real runs) and reads initial_items
  return { model: route.model, instructions, ...(route.dialect === 'codex' ? { initial_items: [{ type: 'message', role: 'developer', content: [{ type: 'input_text', text: instructions }] }] } : {}), audio: { output: { voice: liveVoice(config.voice) } }, delegation: { type: 'client' } };
}

/** Creates the call from the leg's SDP offer: the answer SDP and the provider's call id. Errors carry no secret. */
export async function createLiveCall(route: LiveRoute, offer: string, session: Record<string, unknown>, fetch: LiveFetch, signal?: AbortSignal): Promise<{ answer: string; callId: string }> {
  const codex = route.dialect === 'codex';
  const ids: Record<string, string> = codex ? { 'session-id': randomUUID(), 'thread-id': randomUUID(), 'x-session-id': randomUUID() } : {};
  const body = codex ? { sdp: offer, session } : { session, transport: { type: 'webrtc', sdp: offer } };
  let response;
  try {
    response = await fetch(codex ? CODEX_CALLS_URL : LIVE_SESSIONS_URL, { method: 'POST', headers: { ...route.headers, ...ids, 'Content-Type': 'application/json' }, body: JSON.stringify(body), redirect: 'manual', signal });
  } catch (error) { throw new LiveCallError(0, redactSecrets((error as Error).message || 'no connection', route.secrets)); }
  const text = await response.text().catch(() => '');
  if (response.status < 200 || response.status >= 300) throw new LiveCallError(response.status, redactSecrets(errorText(text) || `HTTP ${response.status}`, route.secrets));
  const json = parseJson(text);
  const answer = codex ? (typeof json?.sdp === 'string' ? json.sdp : text.startsWith('v=') ? text : '') : String((json?.transport as Record<string, unknown> | undefined)?.sdp ?? json?.sdp ?? '');
  const callId = codex ? (/rtc_[A-Za-z0-9_-]+/.exec(response.headers.get('location') ?? '')?.[0] ?? response.headers.get('openai-session-id') ?? String(json?.id ?? ''))
    : String((json?.session as Record<string, unknown> | undefined)?.id ?? json?.id ?? '');
  if (!answer.startsWith('v=') || !callId) throw new LiveCallError(502, 'The voice service answered without a call.');
  return { answer, callId };
}

/** A failed call creation: status 401/403 means the credential, 0 no connection. */
export class LiveCallError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; this.name = 'LiveCallError'; }
}

/** The sideband's address for a created call. */
export const sidebandUrl = (dialect: LiveDialect, callId: string): string =>
  dialect === 'codex' ? `wss://api.openai.com/v1/live/${encodeURIComponent(callId)}` : `wss://api.openai.com/v1/live/sessions/${encodeURIComponent(callId)}/attach`;

export interface SidebandOptions {
  route: LiveRoute;
  callId: string;
  events: LiveVoiceEvents;
  connect: SocketFactory;
  /** relay: no socket – the device relays the data channel (feed) and writes `control` to it. */
  relay?: (event: Record<string, unknown>) => void;
  /** Ends the call at the provider (public: hangup); codex ends with session.close. */
  hangup?: () => void;
  now?: () => number;
  quiet?: boolean;
  instructions: string;
  /**
   * The leg's playback cut (a stop, calls.stop): on – drop the voice's audio now; off – play again. Live has no command
   * that cuts its speech, so the leg does it (OpenAI's guide: "control playback at the client or media relay").
   */
  cut?: (on: boolean) => void;
  /** Tests: the timers (a cut nobody ended, CUT_MAX_MS; the wait for the last words). */
  later?: Later;
}

/** A cut ends when the person talks or the voice's next answer begins; at the latest after this. */
export const CUT_MAX_MS = 15_000;

/**
 * The runtime's side of one Live call (transport webrtc): the sideband socket (or the device relay), the event mapping to
 * LiveVoiceEvents and the controls. Audio never passes here – it runs on the media leg.
 */
export class LiveSideband implements LiveVoiceSession {
  readonly transport = 'webrtc' as const;
  private readonly options: SidebandOptions;
  private socket: EngineSocket | null = null;
  private open = false;
  private closed = false;
  private queue: string[] = [];
  private tries: number[] = [];
  private heardText = '';
  private saidText = '';
  private answering = false;
  /**
   * Something asked for an answer and none has begun: the greeting at the start, the person's words, a post to pass on
   * (tell). A status note (inform) asks for none – the voice that answers it anyway is saying a filler of its own.
   */
  private asked = true;
  private answerAsked = true;
  private delegation: string | null = null;
  private informed = new Map<string, string>();
  private instructions: string;
  private quiet: boolean;
  private readonly last = new LastWords();

  constructor(options: SidebandOptions) {
    this.options = options;
    this.instructions = options.instructions;
    this.quiet = options.quiet ?? false;
    if (!options.relay) this.connect();
  }

  private get codex(): boolean { return this.options.route.dialect === 'codex'; }

  private connect(): void {
    if (this.closed) return;
    const now = (this.options.now ?? Date.now)();
    this.tries = [...this.tries.filter((at) => now - at < SIDEBAND_WINDOW_MS), now];
    let socket: EngineSocket;
    try { socket = this.options.connect(sidebandUrl(this.options.route.dialect, this.options.callId), this.options.route.headers); } catch (error) { this.lost((error as Error).message); return; }
    this.socket = socket;
    socket.on('open', () => { if (this.socket !== socket) return; this.open = true; for (const text of this.queue.splice(0)) socket.send(text); });
    socket.on('message', (data) => { if (this.socket === socket) this.feed(parseJson(String(data))); });
    socket.on('error', () => undefined); // the close that follows decides
    socket.on('close', (code, reason) => { if (this.socket !== socket) return; this.open = false; this.socket = null; if (!this.closed) this.lost(`sideband closed (${code}${String(reason ?? '') ? `: ${String(reason)}` : ''})`); });
  }

  /** The sideband dropped: up to 5 new tries in 15 s, then the call ends (the media alone has no ears for the agents). */
  private lost(why: string): void {
    if (this.closed) return;
    if (this.tries.length < SIDEBAND_TRIES) { this.connect(); return; }
    this.end(redactSecrets(`The call's control line was lost: ${why}`, this.options.route.secrets));
  }

  /** One provider event (sideband or relayed from the device's data channel). */
  feed(event: Record<string, unknown> | undefined): void {
    if (!event || this.closed) return;
    const type = String(event.type ?? '').replace(/^session\.(?=(input_transcript|output_transcript|delegation|turn|usage|output_audio)\b)/, '');
    const events = this.options.events;
    switch (type) {
      case 'input_transcript.added': case 'input_transcript.delta': {
        const text = deltaText(event);
        if (!text) return;
        if (!this.last.on) {
          if (this.answering && !this.turns) this.finishAnswer(''); // no turn events (public dialect): the person talks, the answer is over
          this.uncut(); // the person talks: what the voice says next is an answer to them
        }
        this.asked = true;
        if (!this.heardText) { this.userFlushed = false; events.speechStarted(); }
        this.heardText += text;
        events.heardPartial(this.heardText.trim(), 'person-mic');
        return;
      }
      case 'output_transcript.added': case 'output_transcript.delta': {
        const text = deltaText(event);
        if (!text) return;
        this.flushHeard();
        if (this.last.on) { this.last.end(); return; } // hung up: the person's turn is over and no one hears the answer
        if (!this.answering) this.startAnswer();
        this.saidText += text;
        events.answerDelta?.();
        return;
      }
      case 'turn.created': {
        this.turns = true;
        const role = turnOf(event)?.role;
        if (role === 'assistant') { this.flushHeard(); if (this.last.on) this.last.end(); else if (!this.answering) this.startAnswer(); }
        return;
      }
      case 'turn.done': {
        this.turns = true;
        const turn = turnOf(event);
        const transcript = typeof turn?.transcript === 'string' ? turn.transcript.trim() : '';
        if (turn?.role === 'user') {
          const partly = this.turnFlushed; // an answer began mid-turn: pieces of this turn already went out as lines
          this.turnFlushed = false;
          // its words went out already (the answer began first); else only the rest, never the whole turn again: a repeat
          // would be a second line of the person (hand check 07.12.2026: "Warte, wie" + "heißt die" + "Warte, wie heißt die
          // Datei" made the stop detector's twice rule stop the work).
          if (this.heardText || !this.userFlushed) {
            if (!partly) this.heardText = transcript || this.heardText;
            this.flushHeard();
            this.turnFlushed = false;
          }
          if (this.last.on) this.last.end();
          return;
        }
        if (turn?.role === 'assistant' && !this.last.on) this.finishAnswer(transcript);
        return;
      }
      case 'output_audio.done': case 'response.done': if (!this.last.on) this.finishAnswer(''); return;
      case 'delegation.created': {
        const item = (event.item ?? event.delegation) as Record<string, unknown> | undefined;
        if (item && item.target && item.target !== 'client') return;
        this.delegation = typeof item?.id === 'string' ? item.id : this.delegation;
        this.flushHeard();
        const asked = contentText(item?.content) || this.lastHeard || 'The person asked for help in the call.';
        events.delegated(asked, 'now');
        if (this.last.on) this.last.end();
        return;
      }
      case 'usage.updated': {
        const usage = event.usage as Record<string, unknown> | undefined;
        const limit = event.usage_limit as Record<string, unknown> | undefined;
        events.usage({ ...(typeof usage?.audio_duration_ms === 'number' ? { audioMs: usage.audio_duration_ms } : {}), ...(typeof limit?.status === 'string' ? { planStatus: limit.status } : {}) });
        return;
      }
      case 'error': {
        const error = event.error as Record<string, unknown> | undefined;
        events.error(redactSecrets(String(error?.message ?? event.message ?? 'The voice service reported an error.'), this.options.route.secrets));
        return;
      }
      case 'session.closed': case 'session.ended': case 'call.ended': this.end(String(event.reason ?? '') || undefined); return;
      default: return;
    }
  }

  private lastHeard = '';
  private userFlushed = false;
  /** A piece of the running user turn went out as a heard line (reset at that turn's turn.done). */
  private turnFlushed = false;
  /** The provider reports turns (codex): an answer ends with its turn.done, not when the person starts talking. */
  private turns = false;

  private flushHeard(): void {
    const text = this.heardText.trim();
    this.heardText = '';
    if (!/[\p{L}\p{N}]/u.test(text)) return; // Live splits a user turn: a lone "." or "?" is no line of its own
    this.lastHeard = text;
    this.userFlushed = true;
    this.turnFlushed = true;
    this.options.events.heard(text, 'person-mic');
  }

  /** A new answer: after a cut it is the voice's next words (e.g. "Stopped."), so the leg plays again. */
  private startAnswer(): void {
    if (this.cutAnswerOver) this.uncut();
    this.answering = true;
    this.answerAsked = this.asked; // one ask, one answer: what follows with nothing new is the voice speaking on its own
    this.asked = false;
    this.options.events.answerStarted();
  }

  private cutting = false;
  /** The answer that was cut has ended; the next one plays. */
  private cutAnswerOver = false;
  private cutTimer: { stop(): void } | null = null;

  private uncut(): void {
    if (!this.cutting) return;
    this.cutting = false;
    this.cutAnswerOver = false;
    this.cutTimer?.stop();
    this.cutTimer = null;
    try { this.options.cut?.(false); } catch { /* the leg's own */ }
  }

  private finishAnswer(transcript: string): void {
    if (this.cutting) this.cutAnswerOver = true;
    const text = (transcript || this.saidText).trim();
    const was = this.answering;
    const unasked = was && !this.answerAsked;
    this.saidText = '';
    this.answering = false;
    if (text) this.options.events.said(text, { words: text.split(/\s+/).filter(Boolean).length, ...(unasked ? { unasked: true as const } : {}) });
    if (was || text) this.options.events.answerDone();
  }

  private send(event: Record<string, unknown>): void {
    if (this.closed) return;
    if (this.options.relay) { this.options.relay(event); return; }
    const text = JSON.stringify(event);
    if (this.open && this.socket) this.socket.send(text); else this.queue.push(text);
  }

  /** Context the voice reads, in Live's chunk size. */
  private context(text: string, channel?: 'speakable'): void {
    for (const piece of chunks(text, LIVE_CHUNK_BYTES)) {
      if (this.codex) {
        if (channel && this.delegation) this.send({ type: 'delegation.context.append', delegation_item_id: this.delegation, channel, content: [{ type: 'input_text', text: piece }] });
        else this.send({ type: 'session.context.append', ...(channel ? { channel } : {}), content: [{ type: 'input_text', text: piece }] });
      } else this.send({ type: channel ? 'session.commentary.append' : 'session.thinking.append', delegation_id: this.delegation, content: piece });
    }
  }

  /**
   * A stop (hub → stop.ts): the voice's audio is cut at the leg in this tick. The answer being spoken is dropped; the
   * cut ends when the person talks, when the voice's next answer begins (its "Stopped."), or after CUT_MAX_MS.
   */
  interrupt(): void {
    if (this.closed) return;
    this.cutAnswerOver = !this.answering;
    if (!this.cutting) {
      this.cutting = true;
      try { this.options.cut?.(true); } catch { /* the leg's own */ }
    }
    this.cutTimer?.stop();
    this.cutTimer = (this.options.later ?? later)(CUT_MAX_MS, () => { this.cutTimer = null; this.uncut(); });
  }

  inform(text: string, key?: string): void {
    const clean = text.trim();
    if (!clean) return;
    if (key) { if (this.informed.get(key) === clean) return; this.informed.set(key, clean); }
    this.context(key ? `Update (${key}, replaces the earlier one): ${clean}` : clean);
  }

  tell(text: string): void {
    const clean = text.trim();
    if (!clean) return;
    this.asked = true;
    this.context(clean, 'speakable');
  }

  redirect(instructions: string): void {
    if (instructions === this.instructions) return;
    this.instructions = instructions;
    this.restate(`Background for me, nothing to answer or mention. My standing instructions now, in place of the earlier ones:\n${instructions}`);
  }

  setQuiet(quiet: boolean): void {
    if (this.quiet === quiet) return;
    this.quiet = quiet;
    this.restate(quiet ? QUIET_RULE : 'Quiet mode is over: I answer as before.');
  }

  private restate(asContext: string): void {
    if (this.codex) { this.context(asContext); return; } // ChatGPT refuses an update ("cannot be updated after initialization")
    this.send({ type: 'session.update', session: { instructions: this.quiet ? `${this.instructions}\n\n${QUIET_RULE}` : this.instructions } });
  }

  /**
   * The person hung up (last-words.ts): the voice is cut at the leg at once and nothing it begins now is said; the wait
   * ends when their last turn went out as a heard line, or at `maxMs`. The relay has no ears left (its data channel ended).
   */
  drain(maxMs: number): Promise<void> {
    if (this.closed || this.options.relay) return Promise.resolve();
    if (!this.last.on) {
      this.cutTimer?.stop();
      this.cutTimer = null;
      this.cutting = true;
      try { this.options.cut?.(true); } catch { /* the leg's own */ }
      if (this.answering) this.finishAnswer(''); // heard as far as it got: a line of the call (its turn.done comes too late)
    }
    return this.last.start(maxMs, this.options.later ?? later, () => this.flushHeard());
  }

  close(): void { this.end(); }

  private end(reason?: string): void {
    if (this.closed) return;
    this.last.end();
    this.cutTimer?.stop();
    if (this.codex) { const socket = this.socket; if (socket && this.open) { try { socket.send(JSON.stringify({ type: 'session.close' })); } catch { /* gone */ } } else this.options.relay?.({ type: 'session.close' }); }
    this.closed = true;
    try { this.options.hangup?.(); } catch { /* best effort */ }
    const socket = this.socket;
    this.socket = null;
    try { socket?.close(1000, 'call ended'); } catch { /* gone */ }
    this.options.events.closed(reason);
  }
}

/** UTF-8-safe pieces of at most `max` bytes, split at spaces where it can. */
export function chunks(text: string, max: number): string[] {
  const out: string[] = [];
  let rest = text;
  while (Buffer.byteLength(rest) > max) {
    let cut = rest.length;
    while (cut > 0 && Buffer.byteLength(rest.slice(0, cut)) > max) cut = Math.floor(cut * 0.9);
    const space = rest.lastIndexOf(' ', cut);
    if (space > cut / 2) cut = space;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trimStart();
  }
  if (rest.trim()) out.push(rest.trim());
  return out.filter(Boolean);
}

function parseJson(text: string): Record<string, unknown> | undefined {
  try { const value = JSON.parse(text) as unknown; return value && typeof value === 'object' ? value as Record<string, unknown> : undefined; } catch { return undefined; }
}

function errorText(text: string): string {
  const json = parseJson(text);
  const error = json?.error as Record<string, unknown> | string | undefined;
  const message = typeof error === 'string' ? error : typeof error?.message === 'string' ? error.message : typeof json?.detail === 'string' ? json.detail : '';
  return (message || text).slice(0, 300);
}

function deltaText(event: Record<string, unknown>): string {
  if (typeof event.delta === 'string') return event.delta;
  const item = event.item as Record<string, unknown> | undefined;
  if (typeof item?.text === 'string') return item.text;
  return typeof event.text === 'string' ? event.text : '';
}

function turnOf(event: Record<string, unknown>): Record<string, unknown> | undefined {
  return (event.turn ?? event.item) as Record<string, unknown> | undefined;
}

function contentText(content: unknown): string {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  return content.map((part) => (part && typeof (part as Record<string, unknown>).text === 'string' ? (part as Record<string, unknown>).text as string : '')).join(' ').trim();
}
