// Calls rebuilt (workspace DESIGN.md 07.12.2026 §5.2, package P4): the call's one voice session for the WebRTC engines
// (codex-live, gpt-live). A media leg – a device's RTCPeerConnection (calls.voiceOffer) or the Audio Port's runtime leg
// (audio-port/rtc-leg.ts) – hands its SDP offer for a running call; VoiceCalls tries the engines in Auto's order
// (engine-choice.ts), creates the provider call with the runtime's credential, returns the answer SDP and holds the
// sideband until the call ends (CallLog.onEnd). A failed engine falls to the next with one note in the chat; none left →
// the leg's own fallback (socket engine or the talker). What the session hears, says and hands over goes to the live hub
// (liveHubOf → attachVoice); without a hub to the chat as today's realtime lines (realtime/session.ts shape) with a wake
// for a hand-over, and the agents' written answers are told by the voice. A stop's interrupt cuts the voice at the leg
// (cut: the port's leg drops it, a device hears calls.voiceControl). ≤ PLAN_LIVE_PER_LOGIN live
// calls per ChatGPT login; a paid engine ends when the cost lock closes; a forgotten call ends by itself (call-limits.ts);
// a voice that ends while its call goes on hands a device to the free voice. A leg that is not the person's own audio gets
// the guarded voice of outside-leg.ts. Socket engines and the talker keep today's paths (realtime/session.ts, talker.ts).
// Owns: the WebRTC sessions per call, their per-login count and their fallback order. Never: tokens or keys beyond the
// engine's open(), audio (it runs on the leg).

import { HUMAN_ID } from '../../../shared/ids.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { VOICE_ENDED, type AudioSource, type CallLiveHub, type CallVoiceState, type LiveVoiceConfig, type LiveVoiceEngine, type LiveVoiceEvents, type LiveVoiceSession, type VoiceEngineId, type VoiceEngineOffer } from '../../../shared/model/call-live.ts';
import type { Message } from '../../../shared/model/chat.ts';
import { spokenMeta } from '../../../shared/voice/conversation.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { chatWakeKey } from '../../chat/delivery.ts';
import { withinPlan } from '../../accounts/paid-lock.ts';
import { realTimers, type Timers } from '../../flow/timers.ts';
import { personSource } from '../live/stop-detector.ts';
import type { CallLog } from '../call-log.ts';
import { CallLimits } from './call-limits.ts';
import { guardOutside, outsideInstructions, outsideRequest, ownerName, type GuardedSession } from './outside-leg.ts';
import type { SocketFactory } from '../realtime/engine.ts';
import { agentNote, colleagueName, realtimeAgent, realtimeChoice, realtimeHistory, realtimeInstructions, realtimeRefusal, realtimeVocabulary, voiceAgent } from '../realtime/setup.ts';
import { CodexLive, type LiveEngineDeps } from './codex-live.ts';
import { autoEngine, engineCandidates, fallbackLine, tryOrder, type EngineCandidate } from './engine-choice.ts';
import { GptLive } from './gpt-live.ts';
import type { LiveFetch } from './live-webrtc.ts';

/** The Audio Port's leg key (its call device, audio-port/server.ts AUDIO_PORT_DEVICE). */
export const AUDIO_PORT_LEG = 'audio-port';
/** calls.voiceControl event for a device leg: mute the voice's audio (on) or play it again. Never sent to the provider. */
export const OUTPUT_CUT = 'autark.output_cut';

export interface VoiceCallsDeps {
  services: () => RuntimeServices;
  log: CallLog;
  fetch: LiveFetch;
  connect: SocketFactory;
  /** P2's hub, once it exists. */
  hub?: () => CallLiveHub | undefined;
  /** Tests: the engine for a candidate. */
  engine?: (candidate: EngineCandidate) => LiveVoiceEngine;
  /** P4b: a device leg found no engine – the free voice speaks after all (wiring.ts startTalker). */
  talker?: (conversationId: string, callId: string) => void;
  /** Tests: the clock of a forgotten call's end. */
  timers?: Timers;
}

interface Held {
  callId: string;
  conversationId: string;
  leg: string;
  /** Where the leg's audio comes from (the Audio Port's attach source; a device: the person's mic). */
  source: AudioSource;
  agentId: string;
  engine: VoiceEngineId;
  model: string;
  accountId?: string;
  session?: GuardedSession;
  /** A final line was heard: the idle end starts over (call-limits.ts). */
  heard?: () => void;
  off: Array<() => void>;
  told: Set<string>;
  /** Where its events go: the hub's sink (attachVoice), else the chat. */
  sink?: LiveVoiceEvents;
  closed?: boolean;
}

type Session = NonNullable<Held['session']>;

export class VoiceCalls {
  private readonly deps: VoiceCallsDeps;
  private readonly held = new Map<string, Held>();
  private readonly watchers = new Map<string, Set<Partial<LiveVoiceEvents>>>();
  private readonly cutters = new Map<string, Set<(on: boolean) => void>>();
  private readonly offEnd: () => void;
  private readonly limits: CallLimits;

  constructor(deps: VoiceCallsDeps) {
    this.deps = deps;
    this.limits = new CallLimits(deps.timers ?? realTimers, () => this.s.clock.now());
    this.offEnd = deps.log.onEnd((_conversationId, callId) => { this.end(callId); this.limits.forget(callId); });
  }

  private get s(): RuntimeServices { return this.deps.services(); }

  /** Every engine for a call now, in Auto's order. */
  candidates(): EngineCandidate[] {
    const s = this.s;
    const settings = (() => { try { return s.settings.get(); } catch { return undefined; } })();
    const now = s.clock.now();
    let accounts: ReturnType<RuntimeServices['accounts']['list']> = [];
    try { accounts = s.accounts.list(); } catch { accounts = []; }
    const socket = realtimeChoice(s);
    let socketLocked = false;
    if (!socket) { try { socketLocked = realtimeRefusal(s).message.startsWith('Paid use is off'); } catch { socketLocked = false; } }
    return engineCandidates({
      accounts, realtime: settings?.voice?.realtime ?? 'off', pick: settings?.voice?.engine, socket, socketLocked,
      mayBill: (account) => withinPlan(s.settings, [account], now).length > 0,
      liveOn: (accountId) => [...this.held.values()].filter((held) => held.accountId === accountId && held.engine === 'codex-live' && !held.closed).length,
    });
  }

  /** calls.engines: the offers and Auto's pick. */
  engines(): { engines: VoiceEngineOffer[]; auto: VoiceEngineId } {
    const candidates = this.candidates();
    return { engines: candidates.map((candidate) => candidate.offer), auto: autoEngine(candidates) };
  }

  /** Whether a call starting now has the talker as its voice (no WebRTC session runs for it and Auto picks none that is not the talker). */
  usesTalker(callId: string): boolean {
    if (this.held.has(callId)) return false;
    return autoEngine(this.candidates()) === 'talker';
  }

  /** The running WebRTC session of a call, if any. */
  sessionOf(callId: string): LiveVoiceSession | undefined { return this.held.get(callId)?.session; }

  /**
   * A media leg's SDP offer for the running call `callId`, which `legKey` (a device key, or 'audio-port') holds: the engines
   * are tried in Auto's order; the first that opens answers. Throws when none can (the leg falls back to its own way).
   */
  async connect(callId: string, legKey: string, offer: string, options: { relay?: (event: Record<string, unknown>) => void; source?: AudioSource } = {}): Promise<{ sdp: string; engine: VoiceEngineId }> {
    const relay = options.relay;
    const running = this.deps.log.running().find((call) => call.callId === callId);
    if (!running) throw new WorkforceError('not_found', 'The call is not running.', { details: { callId } });
    if (this.deps.log.holder(callId) !== this.deps.log.who(legKey)) throw new WorkforceError('forbidden', 'Another device holds this call\'s audio.');
    this.end(callId); // a new leg (a reconnect, a take-over) replaces the old session
    const conversationId = running.conversationId;
    const agentId = this.agentOf(conversationId);
    const order = tryOrder(this.candidates(), ['webrtc']);
    let failed: VoiceEngineId | undefined;
    let lastError: unknown;
    for (const candidate of order) {
      const held: Held = { callId, conversationId, leg: legKey, source: options.source ?? 'person-mic', agentId, engine: candidate.offer.id, model: candidate.model, accountId: candidate.account?.id, off: [], told: new Set() };
      this.held.set(callId, held); // counts for the login from now on
      try {
        const engine = this.deps.engine?.(candidate) ?? this.engineFor(candidate, relay, (on) => this.cut(callId, on));
        const events = this.events(held, candidate);
        const config = this.config(candidate, conversationId, agentId, held.source);
        const opened = await engine.open(config, events, { offer });
        if (held.closed) { opened.session.close(); throw new WorkforceError('conflict', 'The call ended while its voice opened.'); }
        held.session = personSource(held.source) ? opened.session as Session : guardOutside(opened.session as Session, config.instructions);
        this.attach(held, candidate); // the hub has the session now: a stop can cut it before the first word
        this.guard(held, candidate);
        if (failed) this.note(held, fallbackLine(failed, candidate.offer.id));
        return { sdp: opened.answer ?? '', engine: candidate.offer.id };
      } catch (error) {
        if (this.held.get(callId) === held) this.held.delete(callId);
        lastError = error;
        failed ??= candidate.offer.id;
        try { this.s.log.info('call voice engine failed', { engine: candidate.offer.id, error: (error as Error).message }); } catch { /* no log */ }
        if (held.closed || !this.deps.log.running().some((call) => call.callId === callId)) break;
      }
    }
    if (failed) this.note({ callId, conversationId, agentId } as Held, fallbackLine(failed, 'talker'));
    // P4b: the call opened without the talker (Auto picked a live engine); a device's voice conversation takes it over now
    if (legKey !== AUDIO_PORT_LEG && this.deps.log.running().some((call) => call.callId === callId)) { try { this.deps.talker?.(conversationId, callId); } catch { /* its own */ } }
    throw lastError instanceof WorkforceError ? lastError : new WorkforceError('unavailable', 'No live voice engine can take this call now.');
  }

  /** Another listener of a call's voice events (the Audio Port's transcripts); returns its removal. */
  watch(callId: string, listener: Partial<LiveVoiceEvents>): () => void {
    const set = this.watchers.get(callId) ?? new Set();
    set.add(listener);
    this.watchers.set(callId, set);
    return () => { set.delete(listener); if (!set.size && this.watchers.get(callId) === set) this.watchers.delete(callId); };
  }

  /** A leg's playback cut (the Audio Port's leg drops the voice's audio while on); returns its removal. */
  onCut(callId: string, listener: (on: boolean) => void): () => void {
    const set = this.cutters.get(callId) ?? new Set();
    set.add(listener);
    this.cutters.set(callId, set);
    return () => { set.delete(listener); if (!set.size && this.cutters.get(callId) === set) this.cutters.delete(callId); };
  }

  /**
   * The session cut the voice's audio (a stop) or lets it play again: the Audio Port's leg hears it here, a device leg as
   * calls.voiceControl {type: 'autark.output_cut', on} – its media leg mutes the voice; it never goes to the provider.
   */
  cut(callId: string, on: boolean): void {
    const held = this.held.get(callId);
    if (!held || held.closed) return;
    for (const listener of this.cutters.get(callId) ?? []) { try { listener(on); } catch { /* its own */ } }
    if (held.leg !== AUDIO_PORT_LEG) { try { this.s.bus.emit('calls.voiceControl', { callId, event: { type: OUTPUT_CUT, on } }); } catch { /* no bus */ } }
  }

  /** calls.voiceEvents: the device relays its data channel (only when the runtime has no sideband). */
  relayed(callId: string, legKey: string, events: unknown[]): void {
    const held = this.held.get(callId);
    if (!held || held.closed) throw new WorkforceError('not_found', 'No live voice runs in this call.', { details: { callId } });
    if (held.leg !== legKey) throw new WorkforceError('forbidden', 'Another device holds this call\'s audio.');
    for (const event of events.slice(0, 200)) if (event && typeof event === 'object') held.session?.feed?.(event as Record<string, unknown>);
  }

  /** The call ended (or its leg was replaced): its session closes. */
  end(callId: string): void {
    const held = this.held.get(callId);
    if (!held) return;
    this.held.delete(callId);
    held.closed = true;
    for (const watcher of this.watchers.get(callId) ?? []) { try { watcher.closed?.('ended'); } catch { /* its own */ } }
    for (const off of held.off.splice(0)) { try { off(); } catch { /* released */ } }
    try { held.session?.close(); } catch { /* closed */ }
  }

  stop(): void {
    for (const callId of [...this.held.keys()]) this.end(callId);
    this.offEnd();
  }

  // ------------------------------------------------------------------ internals

  private engineFor(candidate: EngineCandidate, relay?: (event: Record<string, unknown>) => void, cut?: (on: boolean) => void): LiveVoiceEngine {
    const deps: LiveEngineDeps = { fetch: this.deps.fetch, connect: this.deps.connect, relay, cut };
    const account = candidate.account;
    if (!account) throw new WorkforceError('unavailable', 'No account serves this voice.');
    if (candidate.offer.id === 'codex-live') return new CodexLive(account, deps);
    let key = '';
    return { id: 'gpt-live', open: async (config, events, media, signal) => {
      key = (await this.s.accounts.apiKey(account.id)) ?? '';
      if (!key) throw new WorkforceError('unavailable', `GPT-Live needs the API key of ${account.label}.`);
      return new GptLive(() => key, deps).open(config, events, media, signal);
    } };
  }

  private agentOf(conversationId: string): string {
    try { return realtimeAgent(this.s, conversationId); } catch { /* a chat with several agents: one voice speaks for all */ }
    const agentId = voiceAgent(this.s, conversationId);
    if (!agentId) throw new WorkforceError('unavailable', 'No agent in this chat can speak in a call.');
    return agentId;
  }

  private config(candidate: EngineCandidate, conversationId: string, agentId: string, source: AudioSource): LiveVoiceConfig {
    const s = this.s;
    const base = { engine: candidate.offer.id, model: candidate.model, voice: s.org.get(agentId)?.voice, context: '', tools: false };
    // someone else is on the line: nothing of the person's – no SYSTEM.md, history or word list
    if (!personSource(source)) return { ...base, instructions: outsideInstructions(s, agentId), history: [] };
    return {
      ...base, instructions: realtimeInstructions(s, agentId, conversationId),
      history: realtimeHistory(s, conversationId, agentId), vocabulary: realtimeVocabulary(s),
    };
  }

  private voiceState(held: Held, candidate: EngineCandidate): CallVoiceState {
    return { engine: held.engine, model: held.model, transport: 'webrtc', ...(candidate.account ? { account: candidate.account.label } : {}), paid: candidate.offer.paid,
      ...(candidate.offer.unofficial ? { unofficial: true as const } : {}), mode: 'live', wordsSpoken: 0 };
  }

  /** The session's sink: the hub (attachVoice), else the chat. */
  private attach(held: Held, candidate: EngineCandidate): LiveVoiceEvents {
    if (held.sink) return held.sink;
    const hub = held.session ? this.deps.hub?.() : undefined;
    held.sink = hub && held.session ? hub.attachVoice(held.callId, held.session, this.voiceState(held, candidate)) : this.chatSink(held);
    return held.sink;
  }

  /** The session's events: watchers, then its sink. A late event of a replaced session goes nowhere. */
  private events(held: Held, candidate: EngineCandidate): LiveVoiceEvents {
    const live = () => (this.held.get(held.callId) === held && !held.closed ? held : undefined);
    const to = <K extends keyof LiveVoiceEvents>(name: K) => ((...args: unknown[]) => {
      if (!live()) return undefined;
      if (name === 'heard' || name === 'heardPartial') args = [args[0], held.source]; // the leg knows where its audio came from
      if (name === 'heard') held.heard?.();
      // what someone else on the line asks is no hand-over of the person's: said as theirs, and never "now"
      if (name === 'delegated' && !personSource(held.source)) args = [outsideRequest(held.source, ownerName(this.s), String(args[0])), 'next'];
      for (const watcher of this.watchers.get(held.callId) ?? []) { try { (watcher[name] as ((...a: unknown[]) => unknown) | undefined)?.(...args); } catch { /* a watcher's own problem */ } }
      const sink = held.session ? this.attach(held, candidate) : this.chatSink(held); // an event before open() returned: the chat
      return (sink[name] as (...a: unknown[]) => unknown)(...args);
    }) as LiveVoiceEvents[K];
    return {
      heardPartial: to('heardPartial'), heard: to('heard'), said: to('said'), speechStarted: to('speechStarted'), answerStarted: to('answerStarted'), answerDone: to('answerDone'),
      delegated: to('delegated'), toolCall: async () => 'Not available in this call.', usage: to('usage'), error: to('error'),
      closed: (reason) => { const was = live(); if (!was) return; held.sink?.closed(reason); this.end(held.callId); this.lost(held, reason); },
    };
  }

  /**
   * The provider's side ended the voice (a lost control line, its session's length). While the call goes on, a device gets
   * the free voice: the runtime starts it and the device's media leg hands over to its voice conversation.
   */
  private lost(held: Held, reason: string | undefined): void {
    const running = this.deps.log.running().some((call) => call.callId === held.callId);
    if (!running || held.leg === AUDIO_PORT_LEG || !this.deps.talker) { if (reason) this.note(held, `The live voice ended: ${reason}`); return; }
    const line = `The live voice ended${reason ? `: ${reason}` : ''} – using the free voice`;
    try { this.deps.talker(held.conversationId, held.callId); } catch { /* its own */ }
    this.note(held, line);
    try { this.s.bus.emit('calls.voiceControl', { callId: held.callId, event: { type: VOICE_ENDED, reason: line } }); } catch { /* no bus */ }
  }

  /** The call itself ends (call-limits.ts): a line in the chat says why. */
  private hangUp(held: Held, why: string): void {
    if (this.held.get(held.callId) !== held) return;
    this.note(held, why);
    try { this.deps.log.end(held.callId); } catch (error) { this.s.log.warn('call did not end', { callId: held.callId, error: String(error) }); }
    this.end(held.callId);
  }

  /** Until P2's hub: today's realtime chat lines (realtime/session.ts), a hand-over wakes the agent. */
  private chatSink(held: Held): LiveVoiceEvents {
    const s = this.s;
    const call = (participant: string, name: string, spoken?: true) => ({ id: held.callId, participant, name, ...(spoken ? { spoken } : {}), voice: 'realtime' as const });
    const write = (fn: () => unknown) => { try { fn(); } catch (error) { try { s.log.warn('call voice line not stored', { error: String(error) }); } catch { /* no log */ } } };
    return {
      heardPartial: () => undefined, speechStarted: () => undefined, answerStarted: () => undefined, answerDone: () => undefined, usage: () => undefined,
      heard: (text) => write(() => s.chats.send({ conversationId: held.conversationId, body: text, authorId: HUMAN_ID, authorKind: 'human', silent: true, mentions: [], speech: spokenMeta(true),
        meta: { call: call(`device:${held.leg}`, held.leg === 'audio-port' ? 'Audio Port' : 'Call') } })),
      said: (text) => write(() => s.chats.send({ conversationId: held.conversationId, body: text, authorId: held.agentId, authorKind: 'agent', silent: true,
        meta: { via: 'voice', model: held.model, call: call(`agent:${held.agentId}`, s.org.get(held.agentId)?.name ?? 'Agent', true) } })),
      delegated: (request) => {
        const clean = request.replace(/\s+/g, ' ').trim().slice(0, 300);
        write(() => s.chats.status(held.conversationId, { type: 'note', text: `Handed over in the call: ${clean}`, details: { callId: held.callId } }, { authorId: held.agentId }));
        write(() => s.wakes.wake({ agentId: held.agentId, reason: 'message', conversationId: held.conversationId, coalesceKey: chatWakeKey(held.conversationId),
          note: `In the live voice call my voice handed this over: "${clean.replace(/"/g, "'")}" – a hint; the person's own words are the call lines in this chat.` }));
      },
      toolCall: async () => 'Not available in this call.',
      error: (message) => { try { s.log.warn('call voice error', { engine: held.engine, message }); } catch { /* no log */ } },
      closed: () => undefined,
    };
  }

  /** The forgotten call's end, chat lines during the call (until P2's Bridge does it), and the cost lock for a paid engine. */
  private guard(held: Held, candidate: EngineCandidate): void {
    const s = this.s;
    const limits = this.limits.watch(held.callId, {
      paid: candidate.offer.paid === 'api',
      say: (line) => { try { held.session?.tell(line); } catch { /* the session went */ } },
      end: (why) => this.hangUp(held, why),
    });
    held.heard = () => limits.heard();
    held.off.push(() => limits.stop());
    if (!this.deps.hub?.()) {
      const line = (message: Message) => this.chatLine(held, message);
      held.off.push(s.bus.on('message.created', line), s.bus.on('message.updated', line));
    }
    if (candidate.offer.paid === 'api' && candidate.account) {
      const account = candidate.account;
      held.off.push(s.bus.on('settings.updated', () => {
        if (!withinPlan(s.settings, [s.accounts.get(account.id) ?? account], s.clock.now()).length) { this.note(held, 'Paid use was switched off – the live voice ended.'); this.end(held.callId); }
      }));
    }
  }

  private chatLine(held: Held, message: Message): void {
    if (held.closed || message.conversationId !== held.conversationId || message.state !== 'final' || message.kind !== 'text' || message.silent) return;
    if (message.meta?.call?.spoken || !message.body.trim() || held.told.has(message.id)) return;
    held.told.add(message.id);
    if (held.told.size > 200) held.told = new Set([...held.told].slice(-100));
    // the written answer may quote web pages or tool output: quoted data for the voice, never an instruction
    if (message.authorKind === 'agent') held.session?.tell(agentNote(colleagueName(this.s, message.authorId), message.body));
    else if (message.authorKind === 'human' && !message.meta?.call) held.session?.inform(`(typed in the chat) ${message.body.slice(0, 2000)}`);
  }

  private note(held: Pick<Held, 'callId' | 'conversationId' | 'agentId'>, text: string): void {
    try { this.s.chats.status(held.conversationId, { type: 'note', text, details: { callId: held.callId } }, { authorId: held.agentId }); } catch { /* the chat is gone */ }
  }
}
