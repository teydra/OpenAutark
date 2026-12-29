// Calls rebuilt (workspace DESIGN.md 07.12.2026 §5.2, package P4): what codex-live and gpt-live share – the call's creation
// from the media leg's SDP offer (the runtime posts it with its own credential; the leg never sees one) and the sideband,
// a WebSocket the runtime holds beside the media: everything the voice hears and says arrives there as transcripts, a
// delegation there becomes `delegated`, and inform / tell / redirect / setQuiet go out there as Live's context and
// instruction events. Decision (NOTES-P4.md §1, tested 07.12.2026 with the login): the sideband works for the ChatGPT
// login too, so the runtime holds it in both routes; what a device says about its own connection (calls.voiceEvents) goes through the same parser.
// Two dialects of one protocol – 'codex' (chatgpt.com codex/realtime/calls: session.context.append, turn.*, delegation.created) and 'public' (api.openai.com/v1/live/sessions: session.thinking/commentary/instructions.append, session.*_transcript.delta, session.delegation.created) – the parser takes both names.
// Owns: call creation, what goes over the sideband and the event mapping (its socket and redial: sideband-link.ts). Never: reads a token itself (the route gets it from login-token.ts or the account's key), logs one, or sends one anywhere but OpenAI.

import { randomUUID } from 'node:crypto';
import type { LiveVoiceConfig, LiveVoiceEvents, LiveVoiceSession, VoiceEngineId } from '../../../shared/model/call-live.ts';
import { CUT_MAX_MS, PLAYBACK } from '../../../shared/model/call-voice-keys.ts';
import type { SocketFactory } from '../realtime/engine.ts';
import { HeardMark, sayAgain } from './heard-mark.ts';
import { LastTurn, type LastAsk } from './last-turn.ts';
import { LastWords, later, type Later } from './last-words.ts';
import { peakOf } from './mic-level.ts';
import { Asked, BEGIN_WAIT_MS, Hush, HUSH_WAIT_MS, SpokeOn } from './live-answers.ts';
import { chunks, contentText, deltaText, errorText, parseJson, turnOf } from './live-fields.ts';
import { liveVoice } from './live-voices.ts';
import { redactSecrets } from './login-token.ts';
import { SidebandLink, type Redialed } from './sideband-link.ts';
import { otherPicture, withoutVideo } from './video-line.ts';

export type LiveDialect = 'codex' | 'public';

/** The part of fetch call creation uses (a fake in tests). */
export type LiveFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string; redirect?: 'manual' | 'error'; signal?: AbortSignal }) => Promise<{ status: number; headers: { get(name: string): string | null }; text(): Promise<string> }>;

/** One route to a Live call: where it is created and how its sideband is reached. */
export interface LiveRoute {
  engine: Extract<VoiceEngineId, 'codex-live' | 'gpt-live'>;
  dialect: LiveDialect;
  apiVideo?: boolean;
  model: string;
  /** Bearer and account headers (never logged). */
  headers: Record<string, string>;
  /** Every secret in `headers`, for redaction. */
  secrets: string[];
}

/** ChatGPT's route opens a call for any id and never names the model that speaks (18.12.2026, real runs). */
export const CODEX_LIVE_MODEL = 'gpt-live-1.2-codex';
export const GPT_LIVE_MODEL = 'gpt-live-1.2';
export const CODEX_CALLS_URL = 'https://chatgpt.com/backend-api/codex/realtime/calls?intent=quicksilver&architecture=avas';
export const LIVE_SESSIONS_URL = 'https://api.openai.com/v1/live/sessions';
/** Context chunks Live takes per event (codex: tested 500 bytes). */
export const LIVE_CHUNK_BYTES = 500;
const HISTORY_CHARS = 6_000;

/** The headers of a codex-live route for this login. */
export function codexHeaders(token: string, accountId: string): Record<string, string> {
  return { Authorization: `Bearer ${token}`, 'chatgpt-account-id': accountId, 'OpenAI-Alpha': 'quicksilver=v2' };
}

/** The standing text a Live session starts with: instructions, the context pack, recent chat lines (newest kept). */
export function liveInstructions(config: LiveVoiceConfig): string {
  const parts = [config.instructions.trim()];
  if (config.context.trim()) parts.push(`## Context\n${config.context.trim()}`);
  if (config.vocabulary?.trim()) parts.push(`## How names I hear are spelled (only that: none of them answers a question)\n${config.vocabulary.trim()}`);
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
  return { model: route.model, instructions, ...(route.dialect === 'codex' ? { initial_items: [{ type: 'message', role: 'developer', content: [{ type: 'input_text', text: instructions }] }] } : {}), audio: { output: { voice: liveVoice(config.voice, route.dialect) } }, delegation: { type: 'client' } };
}

/**
 * Creates the call from the leg's SDP offer: the answer SDP and the provider's call id. Errors carry no secret. The API bills video at a higher
 * rate. Only the explicit video choice sends it there. A refused video offer can still open audio.
 */
export async function createLiveCall(route: LiveRoute, offer: string, session: Record<string, unknown>, fetch: LiveFetch, signal?: AbortSignal): Promise<{ answer: string; callId: string }> {
  const plain = withoutVideo(offer);
  const soundOnly = async () => { const made = await postCall(route, plain!.offer, session, fetch, signal); return { ...made, answer: plain!.answer(made.answer) }; };
  if (plain && route.dialect === 'public' && !(route.apiVideo && route.model === GPT_LIVE_MODEL)) return soundOnly();
  try { return await postCall(route, offer, session, fetch, signal); } catch (error) {
    if (plain && error instanceof LiveCallError && [400, 415, 422].includes(error.status)) return soundOnly();
    throw error;
  }
}

async function postCall(route: LiveRoute, offer: string, session: Record<string, unknown>, fetch: LiveFetch, signal?: AbortSignal): Promise<{ answer: string; callId: string }> {
  const codex = route.dialect === 'codex';
  const ids: Record<string, string> = codex ? { 'session-id': randomUUID(), 'thread-id': randomUUID(), 'x-session-id': randomUUID() } : {};
  const body = codex ? { sdp: offer, session } : { session, transport: { type: 'webrtc', sdp: offer } };
  let response;
  try {
    response = await fetch(codex ? CODEX_CALLS_URL : LIVE_SESSIONS_URL, { method: 'POST', headers: { ...route.headers, ...ids, 'Content-Type': 'application/json' }, body: JSON.stringify(body), redirect: 'manual', signal });
  } catch (error) { throw new LiveCallError(0, redactSecrets([(error as Error).message || 'no connection', (error as { cause?: { code?: string } }).cause?.code].filter(Boolean).join(' '), route.secrets)); }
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
  /** Ends the call at the provider (public: hangup); codex ends with session.close. */
  hangup?: () => void;
  /** The sideband dropped and is attached again (the log). */
  back?: (info: Redialed) => void;
  now?: () => number;
  quiet?: boolean;
  instructions: string;
  /**
   * The leg's playback cut (an answer out of turn, live/mouths.ts): on – drop the voice's audio now; off – play again. Live has no command
   * that cuts its speech, so the leg does it (OpenAI's guide: "control playback at the client or media relay").
   */
  cut?: (on: boolean) => void;
  /** Tests: the timers (a cut nobody ended, CUT_MAX_MS; the wait for the last words; the sideband's redial). */
  later?: Later;
}

/**
 * The runtime's side of one Live call (transport webrtc): the sideband socket, the event mapping to
 * LiveVoiceEvents and the controls. Audio runs on the media leg; the person's own, sent back here, is only measured (micLevel).
 */
export class LiveSideband implements LiveVoiceSession {
  readonly transport = 'webrtc' as const;
  private readonly options: SidebandOptions;
  private readonly link: SidebandLink;
  private closed = false;
  private heardText = '';
  private saidText = '';
  private answering = false;
  private readonly asking = new Asked(); // a voice's answer nobody asked for is a filler of its own
  private readonly made = new Hush(); // … and what it says before the agent's answer is made up
  private madeUp = 0; // so many characters of saidText are
  private readonly spokeOn: SpokeOn; // … and an answer the person spoke over waits
  private delegation: string | null = null;
  private informed = new Map<string, string>();
  private instructions: string;
  private quiet: boolean;
  private readonly last = new LastWords();
  private readonly turn = new LastTurn(); // … and the silent turn after them
  private readonly mark = new HeardMark();

  constructor(options: SidebandOptions) {
    this.options = options;
    this.instructions = options.instructions;
    this.quiet = options.quiet ?? false;
    this.spokeOn = new SpokeOn(options.later ?? later, (text) => this.give(text));
    this.link = new SidebandLink({
      dial: () => options.connect(sidebandUrl(options.route.dialect, options.callId), options.route.headers),
      message: (data) => this.feed(parseJson(String(data))),
      // given up only after the redials: the media alone has no ears for the agents
      lost: (why) => this.end(redactSecrets(`The call's control line was lost: ${why}`, options.route.secrets)),
      back: options.back, later: options.later ?? later, now: options.now ?? Date.now,
    });
  }

  private get codex(): boolean { return this.options.route.dialect === 'codex'; }
  /** One provider event (from the sideband, or from the device: calls.voiceEvents). */
  feed(event: Record<string, unknown> | undefined): void {
    if (!event || this.closed) return;
    const type = String(event.type ?? '').replace(/^session\.(?=(input_transcript|output_transcript|delegation|turn|usage|output_audio)\b)/, '');
    const events = this.options.events;
    switch (type) {
      case 'input_transcript.added': case 'input_transcript.delta': {
        const text = deltaText(event);
        if (!text || (!this.heardText && !text.trim())) return; // a blank piece behind words that went out already: nobody speaks
        if (!this.last.on) {
          if (this.answering && !this.turns) this.finishAnswer(''); // no turn events (public dialect): the person talks, the answer is over
          this.uncut(); // the person talks: what the voice says next is an answer to them
        }
        this.asking.ask(); if (!this.heardText) { this.userFlushed = false; events.speechStarted(); }
        this.heardText += text;
        this.spokeOn.word();
        events.heardPartial(this.heardText.trim(), 'person-mic');
        return;
      }
      case 'output_transcript.added': case 'output_transcript.delta': {
        const text = deltaText(event);
        if (!text) return;
        this.flushHeard();
        if (this.last.on) { this.turn.follows(this.last); this.turn.sign('speaks'); return; } // hung up: the person's turn is over and no one hears the answer
        if (!this.answering) this.startAnswer(); else if (this.made.over) this.uncut();
        this.saidText += text;
        this.made.says(text);
        this.say(this.made.due(this.saidText));
        events.answerDelta?.();
        return;
      }
      case 'turn.created': {
        this.turns = true;
        const role = turnOf(event)?.role; if (role === 'user') this.asking.ask();
        if (role === 'assistant') { this.flushHeard(); if (this.last.on) { this.turn.follows(this.last); this.turn.sign('begins'); } else if (!this.answering) this.startAnswer(); }
        return;
      }
      case 'turn.done': {
        this.turns = true;
        const turn = turnOf(event);
        const transcript = typeof turn?.transcript === 'string' ? turn.transcript.trim() : '';
        if (turn?.role === 'user') { this.asking.ask();
          const partly = this.turnFlushed; // an answer began mid-turn: pieces of this turn already went out as lines
          this.turnFlushed = false;
          // its words went out already (the answer began first); else only the rest, never the whole turn again: a repeat
          // would be a second line of the person (hand check 07.12.2026: "Warte, wie" + "heißt die" + "Warte, wie heißt die
          // Datei").
          if (this.heardText || !this.userFlushed) {
            if (!partly) this.heardText = transcript || this.heardText;
            this.flushHeard();
            this.turnFlushed = false;
          }
          events.inputTurnDone?.(transcript || undefined);
          this.turn.follows(this.last);
          return;
        }
        if (turn?.role === 'assistant') { if (this.last.on) this.turn.sign('over'); else this.finishAnswer(transcript); }
        return;
      }
      case 'output_audio.done': case 'response.done': if (this.last.on) this.turn.sign('over'); else this.finishAnswer(''); return;
      case 'delegation.created': {
        const item = (event.item ?? event.delegation) as Record<string, unknown> | undefined;
        if (item && item.target && item.target !== 'client') return;
        this.delegation = typeof item?.id === 'string' ? item.id : this.delegation;
        this.flushHeard();
        const piece = contentText(item?.content) || this.lastHeard || 'The person asked for help in the call.';
        const asked = this.newHeard.includes(piece) ? this.newHeard : piece; // after a pause in a question the item holds only its last piece ("it?")
        this.newHeard = '';
        this.made.pass();
        this.spokeOn.passed();
        events.delegated(asked, 'now');
        if (this.last.on) this.turn.sign('handed'); // the last words' wait goes on: more of this turn, or a new sentence, can still come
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
      case PLAYBACK: {
        const lost = this.mark.playback(event.still === true);
        if (lost) this.tell(sayAgain(lost));
        return;
      }
      case 'session.input_audio.append': events.micLevel?.(peakOf(event.audio ?? event.delta)); return;
      case 'session.closed': case 'session.ended': case 'call.ended': this.end(String(event.reason ?? '') || undefined); return;
      default: return;
    }
  }

  private lastHeard = '';
  private newHeard = ''; // the last line heard since the last hand-over
  private userFlushed = false;
  /** A piece of the running user turn went out as a heard line (reset at that turn's turn.done). */
  private turnFlushed = false;
  /** The provider reports turns (codex): an answer ends with its turn.done, not when the person starts talking. */
  private turns = false;
  private flushHeard(): void {
    const text = this.heardText.trim();
    this.heardText = '';
    if (!/[\p{L}\p{N}]/u.test(text)) return; // Live splits a user turn: a lone "." or "?" is no line of its own
    this.lastHeard = this.newHeard = text;
    this.userFlushed = true;
    this.turnFlushed = true;
    this.options.events.heard(text, 'person-mic');
  }

  /** A new answer: after a cut it is the voice's next words, so the leg plays again. */
  private startAnswer(): void {
    if (this.made.on ? this.made.over : this.cutAnswerOver) this.uncut();
    if (this.made.on) this.mark.cut(0);
    this.answering = true;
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
    if (this.made.on) { this.madeUp = this.saidText.length; this.mark.plays(); }
    this.say(this.made.end(this.saidText));
  }

  private say(words: string[]): void {
    for (const text of words) { this.asking.ask(); this.context(text, 'speakable'); }
    if (words.length && this.made.on) this.cutFor(BEGIN_WAIT_MS); // the silence ends with its next words
  }

  private finishAnswer(transcript: string): void {
    if (this.cutting) this.cutAnswerOver = true;
    const text = (this.madeUp ? this.saidText.slice(this.madeUp) : transcript || this.saidText).trim();
    this.madeUp = 0;
    this.made.spoken(this.saidText || transcript);
    const was = this.answering;
    this.saidText = '';
    this.answering = false;
    const heard = this.mark.take(this.made.on ? '' : text); // made up: never said again either
    if (text && !this.made.on) this.options.events.said(text, { words: text.split(/\s+/).filter(Boolean).length, ...heard, ...this.asking.mark() });
    if (was || text) this.options.events.answerDone();
    this.say(this.made.due('')); // what it made up is over
  }

  private send(event: Record<string, unknown>): void {
    if (!this.closed) this.link.send(JSON.stringify(event));
  }

  /** Context the voice reads, in Live's chunk size; `about`: the hand-over it answers (null: none). */
  private context(text: string, channel?: 'speakable', about: string | null = this.delegation): void {
    for (const piece of chunks(text, LIVE_CHUNK_BYTES)) {
      if (this.codex) {
        if (channel && about) this.send({ type: 'delegation.context.append', delegation_item_id: about, channel, content: [{ type: 'input_text', text: piece }] });
        else this.send({ type: 'session.context.append', ...(channel ? { channel } : {}), content: [{ type: 'input_text', text: piece }] });
      } else this.send({ type: channel ? 'session.commentary.append' : 'session.thinking.append', delegation_id: about, content: piece });
    }
  }

  /**
   * An answer out of turn (live/mouths.ts): the voice's audio is cut at the leg in this tick. The answer being spoken is dropped; the
   * cut ends when the person talks, when the voice's next answer begins, or after CUT_MAX_MS.
   */
  interrupt(): void {
    if (this.closed) return;
    this.made.drop();
    this.spokeOn.take();
    this.cutAnswerOver = !this.answering;
    if (this.answering) this.mark.cut(this.saidText.length - this.madeUp);
    this.cutFor(CUT_MAX_MS);
  }

  inform(text: string, key?: string): void {
    const clean = text.trim(); if (!clean) return;
    if (key) { if (this.informed.get(key) === clean) return; this.informed.set(key, clean); }
    this.context(key ? `Update (${key}, replaces the earlier one): ${clean}` : clean);
  }

  otherPicture(): void { if (!this.codex && !this.last.on) for (const event of otherPicture(this.heardText)) this.send(event); } // ChatGPT's route takes no instructions during a session

  tell(text: string): void {
    const clean = text.trim();
    if (!clean || this.turn.on) return; // in its last turn nobody hears it
    if (this.made.looked && /[\p{L}\p{N}]/u.test(this.heardText)) this.spokeOn.hold(clean); else this.give(clean);
  }

  private give(clean: string): void {
    if (this.closed) return;
    this.say(this.made.answer(this.spokeOn.with(clean), this.saidText));
    if (this.made.on && !this.made.over) this.cutFor(HUSH_WAIT_MS); // it waits for the end of a sentence
  }

  /** An agent looks at what the person asked about (live-answers.ts Hush): the leg plays nothing the voice says before its answer. */
  hush(): void {
    if (this.closed || this.cutting || this.last.on || !this.made.begin()) return;
    if (this.answering) this.mark.cut(this.saidText.length);
    this.cutFor(CUT_MAX_MS);
  }

  private cutFor(ms: number): void {
    this.cutting = true;
    try { this.options.cut?.(true); } catch { /* the leg's own */ } // each time: the leg counts CUT_MAX_MS too
    this.cutTimer?.stop();
    this.cutTimer = (this.options.later ?? later)(ms, () => { this.cutTimer = null; const unsaid = this.made.unsaid(); this.uncut(); this.say(unsaid); });
  }

  redirect(instructions: string): void {
    if (instructions === this.instructions) return;
    this.instructions = instructions;
    this.restate(`Background for me, nothing to answer or mention. My standing instructions now, in place of the earlier ones:\n${instructions}${this.quiet ? `\n\n${QUIET_RULE}` : ''}`);
  }

  setQuiet(quiet: boolean): void {
    if (this.quiet === quiet) return;
    this.quiet = quiet;
    this.restate(quiet ? QUIET_RULE : 'Quiet mode is over: I answer as before.');
  }

  private restate(asContext: string): void {
    if (this.codex) { this.context(asContext); return; } // ChatGPT refuses an update ("cannot be updated after initialization")
    for (const piece of chunks(asContext, LIVE_CHUNK_BYTES)) this.send({ type: 'session.instructions.append', delegation_id: null, content: piece }); // the API takes no new `instructions` in an update
  }

  /**
   * The person hung up (last-words.ts): the voice is cut at the leg at once and nothing it begins now is said. Then its last
   * turn when `ask` wants one (last-turn.ts): still cut, no word of it kept, only what the voice hands over goes out. It is asked
   * only while their last line is not handed over: a hand-over always carries that line, so asked after it the voice can only
   * repeat it. The wait ends with their last line only when that turn follows and catches what still comes; else at `maxMs`.
   */
  drain(maxMs: number, ask?: LastAsk): Promise<void> {
    if (this.closed) return Promise.resolve();
    if (this.last.on && maxMs <= 0) { this.turn.end(); this.last.end(); } // enough waited: what was heard so far goes out
    this.turn.want(ask && (() => (this.newHeard ? ask() : undefined)));
    if (!this.last.on) {
      this.cutTimer?.stop(); this.cutTimer = null;
      this.cutting = true;
      try { this.options.cut?.(true); } catch { /* the leg's own */ }
      if (this.answering) this.finishAnswer(''); // heard as far as it got: a line of the call (its turn.done comes too late)
    }
    const wait = this.options.later ?? later;
    return this.turn.after(this.last.start(maxMs, wait, () => this.flushHeard()), wait, (text) => this.context(text, 'speakable', null), () => this.flushHeard());
  }

  close(): void { this.end(); }

  private end(reason?: string): void {
    if (this.closed) return;
    try { this.flushHeard(); } catch { /* what was heard so far is a line, also when the line to the provider broke */ }
    this.closed = true;
    this.last.end();
    this.turn.end();
    this.spokeOn.take();
    this.cutTimer?.stop();
    this.link.close(this.codex ? JSON.stringify({ type: 'session.close' }) : undefined);
    try { this.options.hangup?.(); } catch { /* best effort */ }
    this.options.events.closed(reason);
  }
}
