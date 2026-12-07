// Calls rebuilt (workspace DESIGN.md 07.12.2026 §5.2, package P4): the call's one voice session – whatever voice speaks.
// Every voice a call can run on is an engine behind the seam (shared/model/call-live.ts LiveVoiceEngine, built in
// voice-engines.ts engineFor) and its session is attached to the live hub, so a spoken stop, the Digest's status lines, the
// agents' posts and a redirect reach the voice actually speaking:
//   – WebRTC (codex-live, gpt-live): a media leg – a device's RTCPeerConnection (calls.voiceOffer) or the Audio Port's runtime
//     leg – hands its SDP offer for a running call (connect); the engines are tried in Auto's order (engine-choice.ts), the
//     provider call is created with the runtime's credential, the answer SDP goes back and the sideband is held until the
//     call ends. A failed engine falls to the next with one note in the chat; none left → the free voice (deps.talker).
//   – socket (gpt-realtime, gemini-live): the device's realtime session (realtime/session.ts) opens its provider session here
//     (openSocket); the device keeps the audio queue and the call's chat lines, the hub gets the session.
//   – the free voice (talker): the talker holds the call (holdTalker, when it opens one) and its rows become the seam's events.
// What the session hears, says and hands over goes to the hub (liveHubOf → attachVoice), which stores a WebRTC voice's lines
// in the chat (live/voice-events.ts); without a hub nothing is stored and the agents' written answers are still told by the
// voice. A stop's interrupt cuts the voice at the leg (the port's leg drops it, a device hears calls.voiceControl, a socket
// call's device gets an 'interrupted' event, the talker's running answer is cut). ≤ PLAN_LIVE_PER_LOGIN live calls per
// ChatGPT login; a paid engine ends when the cost lock closes; a forgotten WebRTC call ends by itself (call-limits.ts). One
// place decides which voice a call runs on: candidates() (engine-choice.ts); a live voice that ends while its call goes on –
// lost, or paid use switched off – hands a device to the free voice. A leg that is not the person's own audio gets the guarded voice of outside-leg.ts.
// Owns: the voice sessions per call, their per-login count and their fallback order. Never: tokens or keys beyond the
// engine's open(), audio (it runs on the leg).

import { WorkforceError } from '../../../shared/errors.ts';
import type { StopSignal } from '../../../shared/flow/pending.ts';
import { LAST_WORDS_MS, VOICE_ENDED, type AudioSource, type CallLiveHub, type CallVoiceState, type LiveVoiceConfig, type LiveVoiceEngine, type LiveVoiceEvents, type LiveVoiceSession, type VoiceEngineId, type VoiceEngineOffer } from '../../../shared/model/call-live.ts';
import type { Message } from '../../../shared/model/chat.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { withinPlan } from '../../accounts/paid-lock.ts';
import { realTimers, type Timers } from '../../flow/timers.ts';
import { personSource } from '../live/stop-detector.ts';
import type { CallLog } from '../call-log.ts';
import { CallLimits } from './call-limits.ts';
import { guardOutside, outsideInstructions, outsideRequest, ownerName, type GuardedSession } from './outside-leg.ts';
import type { SocketFactory, VoiceEngine } from '../realtime/engine.ts';
import { agentNote, colleagueName, realtimeAgent, realtimeChoice, realtimeHistory, realtimeInstructions, realtimeRefusal, realtimeVocabulary, voiceAgent } from '../realtime/setup.ts';
import type { CallTalker } from '../talker.ts';
import { TRANSPORT, autoEngine, engineCandidates, fallbackLine, tryOrder, type EngineCandidate } from './engine-choice.ts';
import { cutsLeg, engineFor, type EngineLegs } from './voice-engines.ts';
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
  /** P4b: a device leg found no engine, or a live voice failed – the free voice speaks after all (wiring.ts startTalker). */
  talker?: (conversationId: string, callId: string) => void;
  /** Tests: the clock of a forgotten call's end. */
  timers?: Timers;
  /** The runtime's talker, the engine of the free voice (talker-voice.ts). */
  callTalker?: CallTalker;
  /** Tests: the provider session of a socket engine instead of the adapter. */
  socketEngine?: (key: string, baseUrl: string | undefined) => VoiceEngine;
}

/** A socket call a device opened (realtime/session.ts): the account and model, the leg's audio and what it needs to know. */
export interface SocketCall {
  callId: string;
  conversationId: string;
  /** The device's key (the leg). */
  leg: string;
  agentId: string;
  candidate: EngineCandidate;
  config: LiveVoiceConfig;
  /** The voice's answer audio (PCM16 LE mono 24 kHz) for the device's queue. */
  onAudio(pcm: Uint8Array): void;
  /** A stop cut the voice: the device must drop what it has not played yet. */
  onInterrupt(): void;
  signal?: StopSignal;
}

/** What a device's realtime session gets back: the raw session, whether the hub holds it, its release, and `lose` (end the voice, not the call). */
export interface OpenedSocket { session: LiveVoiceSession; hub: boolean; close(): void; lose(reason: string): void }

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
  /** Where its events go: the hub's sink (attachVoice), else the chat (or nothing, for `own`). */
  sink?: LiveVoiceEvents;
  closed?: boolean;
  /** Hung up: the session waits for the last words' transcript (drain), then the call's voice ends. */
  draining?: true;
  /** The caller (a device's realtime session, the talker) writes the call's chat lines itself: no chat sink, no chat-line guard. */
  own?: true;
  /** That caller's listener for this one session's events. */
  listener?: Partial<LiveVoiceEvents>;
  /** The engine's own session (the hub's is wrapped when a stop must also cut the leg). */
  raw?: LiveVoiceSession;
  /** The hub holds the session. */
  viaHub?: boolean;
}

type Session = NonNullable<Held['session']>;

/** Events that go nowhere: a call whose hub is missing. */
const NO_SINK: LiveVoiceEvents = {
  heardPartial: () => undefined, heard: () => undefined, said: () => undefined, speechStarted: () => undefined, answerStarted: () => undefined, answerDone: () => undefined,
  delegated: () => undefined, toolCall: async () => 'Not available in this call.', usage: () => undefined, error: () => undefined, closed: () => undefined,
};

export class VoiceCalls {
  private readonly deps: VoiceCallsDeps;
  private readonly held = new Map<string, Held>();
  private readonly watchers = new Map<string, Set<Partial<LiveVoiceEvents>>>();
  private readonly cutters = new Map<string, Set<(on: boolean) => void>>();
  private readonly offs: Array<() => void>;
  private readonly limits: CallLimits;

  constructor(deps: VoiceCallsDeps) {
    this.deps = deps;
    this.limits = new CallLimits(deps.timers ?? realTimers, () => this.s.clock.now());
    this.offs = [
      deps.log.onEnd((_conversationId, callId) => { this.lastWords(callId); this.limits.forget(callId); }),
      // the free voice opens with a call only when Auto picks it (a live voice's call has none until its leg fails)
      deps.log.onStart((conversationId, callId) => { try { if (this.usesTalker(callId)) deps.talker?.(conversationId, callId); } catch { /* the voice is not available here: no talker either */ } }),
    ];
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

  /** Whether the talker is the call's voice: it holds the call, or – nothing holds it yet – Auto picks it. */
  usesTalker(callId: string): boolean {
    const held = this.held.get(callId);
    if (held) return held.engine === 'talker';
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
      try {
        const opened = await this.begin(held, candidate, this.config(candidate, conversationId, agentId, held.source), { offer }, { callId, conversationId, relay, cut: (on) => this.cut(callId, on) });
        if (failed) this.note(held, fallbackLine(failed, candidate.offer.id));
        return { sdp: opened.answer ?? '', engine: candidate.offer.id };
      } catch (error) {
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

  /**
   * A device's realtime session (realtime/session.ts) opens its socket voice here: the engine of its provider account, the
   * session attached to the hub like every voice. The device keeps the audio queue and the call's chat lines (`listener`
   * hears the events first); a stop's interrupt reaches the provider and, through `onInterrupt`, the device's playback.
   * Another device's session of the same call is left to its owner to end (a take-over says TAKEN_OVER); a live voice or the
   * talker that held the call gives way.
   */
  async openSocket(call: SocketCall, listener: Partial<LiveVoiceEvents>): Promise<OpenedSocket> {
    const { callId, conversationId } = call;
    const previous = this.held.get(callId);
    if (previous && !previous.own) this.end(callId);
    const held: Held = { callId, conversationId, leg: call.leg, source: call.leg === AUDIO_PORT_LEG ? 'person' : 'person-mic', agentId: call.agentId, engine: call.candidate.offer.id, model: call.candidate.model, accountId: call.candidate.account?.id, off: [], told: new Set(), own: true, listener };
    try {
      await this.begin(held, call.candidate, call.config, {}, { callId, conversationId, onAudio: call.onAudio }, call.signal, call.onInterrupt);
    } catch (error) {
      if (previous?.own && !this.held.has(callId)) this.held.set(callId, previous); // a failed take-over leaves the running session as it was
      throw error;
    }
    const raw = held.raw!;
    return { session: raw, hub: held.viaHub === true, close: () => { if (this.held.get(callId) === held) this.end(callId); else { held.closed = true; try { raw.close(); } catch { /* closed */ } } }, lose: (reason) => this.drop(held, reason) };
  }

  /**
   * The talker holds this call (talker.ts opened its voice for it): its rows become the seam's events and the hub's session –
   * so a spoken stop cuts its answer and the Digest's status and the Bridge's notes reach it. Nothing happens when another
   * voice holds the call or the call is over.
   */
  holdTalker(conversationId: string, callId: string): void {
    if (this.held.has(callId) || !this.deps.callTalker || !this.deps.log.running().some((call) => call.callId === callId)) return;
    const candidate = this.candidates().find((one) => one.offer.id === 'talker');
    if (!candidate) return;
    let agentId = '';
    try { agentId = this.agentOf(conversationId); } catch { /* a group: the talker names its speakers itself */ }
    const held: Held = { callId, conversationId, leg: 'device', source: 'person-mic', agentId, engine: 'talker', model: 'talker', off: [], told: new Set(), own: true };
    const config: LiveVoiceConfig = { engine: 'talker', model: 'talker', instructions: '', context: '', history: [], tools: false };
    void this.begin(held, candidate, config, {}, { callId, conversationId }).catch((error: unknown) => { try { this.s.log.warn('call talker voice not attached', { callId, error: String(error) }); } catch { /* no log */ } });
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

  /** The call ended (or its voice did, with `reason`): its session closes, the hub lets go of it and the listeners hear it. */
  end(callId: string, reason?: string): void {
    const held = this.held.get(callId);
    if (!held) return;
    this.held.delete(callId);
    held.closed = true;
    try { held.listener?.closed?.(reason); } catch { /* its own */ }
    for (const watcher of this.watchers.get(callId) ?? []) { try { watcher.closed?.(reason ?? 'ended'); } catch { /* its own */ } }
    for (const off of held.off.splice(0)) { try { off(); } catch { /* released */ } }
    try { held.sink?.closed(reason); } catch { /* the hub's own */ }
    try { held.session?.close(); } catch { /* closed */ }
  }

  /**
   * The call ended here (the person hung up): a voice that can still get the last words' transcript waits LAST_WORDS_MS for
   * it (F2, hand check 07.12.2026) – its events reach the hub as before –, then the call's voice ends as always.
   */
  private lastWords(callId: string): void {
    const held = this.held.get(callId);
    if (held?.draining) return;
    const drain = held && !held.closed ? held.raw?.drain?.(LAST_WORDS_MS) : undefined;
    if (!held || !drain) { this.end(callId); return; }
    held.draining = true;
    void drain.catch(() => undefined).then(() => { if (this.held.get(callId) === held) this.end(callId); });
  }

  stop(): void {
    for (const callId of [...this.held.keys()]) this.end(callId);
    for (const off of this.offs.splice(0)) off();
  }

  // ------------------------------------------------------------------ internals

  /**
   * One engine for one call, from its first byte to its place in the hub: the engine opens, its session goes to the hub (so a
   * stop can cut it before its first word) and the guards start. Throws what the engine throws; the call keeps no trace then.
   */
  private async begin(held: Held, candidate: EngineCandidate, config: LiveVoiceConfig, media: { offer?: string }, legs: EngineLegs, signal?: StopSignal, onInterrupt?: () => void): Promise<{ session: LiveVoiceSession; answer?: string }> {
    this.held.set(held.callId, held); // counts for the login from now on
    try {
      const engine = this.deps.engine?.(candidate) ?? engineFor(candidate, { services: this.deps.services, fetch: this.deps.fetch, connect: this.deps.connect, talker: this.deps.callTalker, socketEngine: this.deps.socketEngine }, legs);
      const opened = await engine.open(config, this.events(held, candidate), { ...media, source: held.source }, signal); // the leg says where its audio comes from
      if (held.closed) { opened.session.close(); throw new WorkforceError('conflict', 'The call ended while its voice opened.'); }
      held.raw = opened.session;
      const session = (onInterrupt ? cutsLeg(opened.session, onInterrupt) : opened.session) as Session;
      held.session = personSource(held.source) ? session : guardOutside(session, config.instructions);
      this.attach(held, candidate);
      if (!held.own) this.guard(held, candidate);
      return opened;
    } catch (error) {
      if (this.held.get(held.callId) === held) this.held.delete(held.callId);
      throw error;
    }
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
    return { engine: held.engine, model: held.model, transport: TRANSPORT[held.engine], ...(candidate.account ? { account: candidate.account.label } : {}), paid: candidate.offer.paid,
      ...(candidate.offer.unofficial ? { unofficial: true as const } : {}), mode: 'live', wordsSpoken: 0 };
  }

  /** The session's sink: the hub (attachVoice), the one writer of a WebRTC voice's lines; without one nothing is stored. */
  private attach(held: Held, candidate: EngineCandidate): LiveVoiceEvents {
    if (held.sink) return held.sink;
    const hub = held.session ? this.deps.hub?.() : undefined;
    let sink: LiveVoiceEvents | undefined;
    if (hub && held.session) {
      try { sink = hub.attachVoice(held.callId, held.session, this.voiceState(held, candidate)); } catch (error) { // the hub has no entry for this call (no agent in its chat): the call runs without it
        if (!held.own) throw error;
        try { this.s.log.warn('call voice not attached to the hub', { callId: held.callId, error: String(error) }); } catch { /* no log */ }
      }
    }
    held.viaHub = sink !== undefined;
    held.sink = sink ?? NO_SINK;
    return held.sink;
  }

  /** The session's events: the caller's listener and the watchers, then its sink. A late event of a replaced session goes nowhere. */
  private events(held: Held, candidate: EngineCandidate): LiveVoiceEvents {
    const live = () => (this.held.get(held.callId) === held && !held.closed ? held : undefined);
    const to = <K extends keyof LiveVoiceEvents>(name: K) => ((...args: unknown[]) => {
      if (!live()) return undefined;
      if (name === 'heard' || name === 'heardPartial') args = [args[0], held.source]; // the leg knows where its audio came from
      if (name === 'heard') held.heard?.();
      // what someone else on the line asks is no hand-over of the person's: said as theirs, and never "now"
      if (name === 'delegated' && !personSource(held.source)) args = [outsideRequest(held.source, ownerName(this.s), String(args[0])), 'next'];
      for (const listener of [held.listener, ...(this.watchers.get(held.callId) ?? [])]) { try { (listener?.[name] as ((...a: unknown[]) => unknown) | undefined)?.(...args); } catch { /* a listener's own problem */ } }
      const sink = held.session ? this.attach(held, candidate) : NO_SINK; // an event before open() returned: nowhere
      return (sink[name] as (...a: unknown[]) => unknown)(...args);
    }) as LiveVoiceEvents[K];
    return {
      heardPartial: to('heardPartial'), heard: to('heard'), said: to('said'), speechStarted: to('speechStarted'), answerStarted: to('answerStarted'), answerDone: to('answerDone'),
      // a tool of the hub's is the person's to use: none for someone else on the line
      delegated: to('delegated'), toolCall: async (name, args) => (live() && held.session && personSource(held.source) ? this.attach(held, candidate).toolCall(name, args) : 'Not available in this call.'), usage: to('usage'), error: to('error'),
      closed: (reason) => this.drop(held, reason),
    };
  }

  /** The voice ends while nobody hung up: it closes, and the call is handed on (lost). A replaced or closed session: nothing. */
  private drop(held: Held, reason: string | undefined): void {
    if (this.held.get(held.callId) !== held || held.closed) return;
    this.end(held.callId, reason);
    this.lost(held, reason);
  }

  /**
   * The voice ended by itself (a lost control line, its session's length) or paid use went off. While the call goes on, a device gets
   * the free voice: the runtime starts it and a WebRTC device's media leg hands over to its voice conversation. A caller
   * that writes its own lines (`own`) tells its device itself, and its end without a reason is no failure.
   */
  private lost(held: Held, reason: string | undefined): void {
    const takeover = held.engine !== 'talker' && held.leg !== AUDIO_PORT_LEG && this.deps.log.running().some((call) => call.callId === held.callId) && this.deps.talker !== undefined;
    const talk = () => { try { this.deps.talker?.(held.conversationId, held.callId); } catch { /* its own */ } };
    if (held.own) { if (reason && takeover) talk(); return; }
    if (!takeover) { if (reason) this.note(held, `The live voice ended: ${reason}`); return; }
    const line = `The live voice ended${reason ? `: ${reason}` : ''} – using the free voice`;
    talk();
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
        if (!withinPlan(s.settings, [s.accounts.get(account.id) ?? account], s.clock.now()).length) this.drop(held, 'Paid use was switched off');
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
