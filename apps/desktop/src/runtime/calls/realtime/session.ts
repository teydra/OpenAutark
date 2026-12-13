// Realtime voice sessions (calls.realtime*): the low-latency way of a chat's voice mode with the agent its live voice
// speaks as (setup.ts realtimeAgent). It is part of the device's call in that chat (call-log.ts: it opens it or joins the one
// open there; the device's close ends it, other ends leave it to the voice conversation that takes over). The device
// streams microphone audio here (calls.realtimeSend), the runtime keeps the provider connection (the key never leaves the
// runtime) and the device takes the answer audio and turn events with a long poll (calls.realtimePull – nothing runs while
// nobody waits). Both transcripts go into the chat as quiet lines with the call's id (the person's marked live, the agent's
// marked spoken so no voice loop reads it again); real work goes to the agent's full turn (hand_over → a wake with the
// request and a quiet "Handed over" line of the call). The written answer of the agent or a colleague in the chat during
// the session is told by the voice (as quoted chat data, never as an instruction); the person's typed lines become context
// (setup.ts realtimeHistory: the colleagues' earlier lines too, by name). One session per chat; it ends
// with close(), the device's connection closing (also while the provider still connects), a provider failure, no device
// pulling for a minute (idle) or the maximum length.
// 30.11.2026 (feedback 3EF84743): the cost lock (accounts/paid-lock.ts) holds right before the connect, and switching paid
// use off ends a session that costs; the call goes on in the free voice (voice-calls.ts, as for a lost voice).
// B-081: open with a callId takes that call (call-log.ts take) once the provider is open (a failed start leaves the ring
// ringing for the voice conversation): it answers an agent's ring – the voice speaks as the caller and opens with its
// line – or takes the call over (this chat's session of it on another device here then ends; a session whose call row
// shows another holder, also by sync, ends TAKEN_OVER). A ring in a chat with more agents: the voice speaks as the caller for the
// whole team and names the others (calls rebuilt, 07.12.2026).
// Calls v3 (08.12.2026): a callId comes in through call-log.ts attach like every other way in – it answers a ring, takes
// the call when its person holds it on another device (3.1.182: the person's join is the hand-over, no button), else
// joins. A join never ends another device's session: while one runs in this chat, another person's device gets no second
// one (conflict) and the call's voice stays where it is.
// Owns: the sessions, their bounded event queues and the chat lines they write. Never: keeps audio, prices
// anything (the provider bills) or lets another device use a session.

import { HUMAN_ID, newId } from '../../../shared/ids.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import type { Timers } from '../../../shared/flow/timers.ts';
import { REALTIME_MAX_CHUNK, TAKEN_OVER, callHolder, callRecord, callState } from '../../../shared/model/call.ts';
import type { CallDevice, RealtimeOut, RealtimePull } from '../../../shared/model/call.ts';
import type { Message } from '../../../shared/model/chat.ts';
import { spokenMeta } from '../../../shared/voice/conversation.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { chatWakeKey } from '../../chat/delivery.ts';
import { attachOrRefuse, VOICE_ELSEWHERE } from '../call-attach.ts';
import { admit, refuseElsewhere } from '../call-door.ts';
import type { CallLog, Taken } from '../call-log.ts';
import { onlyAccountName } from '../call-row.ts';
import type { LiveVoiceConfig, LiveVoiceEvents, LiveVoiceSession } from '../../../shared/model/call-live.ts';
import { socketCandidate } from '../voice/engine-choice.ts';
import type { LiveFetch } from '../voice/live-webrtc.ts';
import { VoiceCalls, type OpenedSocket } from '../voice/voice-calls.ts';
import type { SocketFactory, VoiceEngine } from './engine.ts';
import { colleagueName, joinVoiceAgent, otherAgents,realtimeAgent, realtimeChoice, realtimeHistory, realtimeInstructions, realtimeRefusal, realtimeVocabulary } from './setup.ts';
import { assertChargeAllowed } from '../../accounts/paid-lock.ts';

export { agentNote } from './setup.ts';

type Unsequenced<T> = T extends unknown ? Omit<T, 'seq'> : never;

const MAX_QUEUE = 1500; // events kept for a device that has not pulled them yet
const PULL_MS = 25_000;
const IDLE_MS = 60_000; // no device pull waiting for this long: the device is gone
const MAX_MS = 60 * 60_000;

export interface RealtimeDeps {
  services: () => RuntimeServices;
  /** The call rows: a session is part of its device's call. */
  log: CallLog;
  connect: SocketFactory;
  timers: Timers;
  /** The runtime's voice calls (voice/voice-calls.ts): the provider session opens there and joins the hub. Without: a private one (tests). */
  voices?: () => VoiceCalls | undefined;
  /** Tests: another engine than the account's adapter. */
  engine?(key: string, baseUrl: string | undefined): VoiceEngine;
  /** A session nobody pulls from ends after this (default 60 s). */
  idleMs?: number;
  /** A session ends after this at most (default 60 min). */
  maxMs?: number;
}

interface Waiter { after: number; resolve(pull: RealtimePull): void; timer: unknown; done?: boolean }

interface Session {
  id: string;
  conversationId: string;
  device: CallDevice;
  /** The device's call in this chat (its lines carry this id) and who holds its row (shared/model/call.ts callHolder). */
  callId: string;
  holder?: string;
  agentId: string;
  model: string;
  engine?: LiveVoiceSession;
  /** The provider session's place in the call's voice seam: whether the hub holds it, and its release. */
  handle?: OpenedSocket;
  queue: RealtimeOut[];
  seq: number;
  waiters: Set<Waiter>;
  closed?: string;
  off: Array<() => void>;
  told: Set<string>; // chat lines already handed to the voice
  idle?: unknown;
}

export class RealtimeCalls {
  private readonly deps: RealtimeDeps;
  private readonly sessions = new Map<string, Session>();
  private privateVoices?: VoiceCalls;
  /** Why the last sessions ended (a pull that comes after the end still learns it – TAKEN_OVER starts no fallback). */
  private readonly gone = new Map<string, string>();

  constructor(deps: RealtimeDeps) {
    this.deps = deps;
  }

  private get s(): RuntimeServices { return this.deps.services(); }

  private voices(): VoiceCalls {
    const shared = this.deps.voices?.();
    if (shared) return shared;
    const noFetch: LiveFetch = () => Promise.reject(new Error('No network in this voice.'));
    return (this.privateVoices ??= new VoiceCalls({ services: this.deps.services, log: this.deps.log, fetch: noFetch, connect: this.deps.connect, socketEngine: this.deps.engine }));
  }

  /** `there` (21.1.69, calls.realtimeOpen): a ring is answered only on the PC that rang – another PC refuses before anything opens. */
  async open(conversationId: string, device: CallDevice, signal?: AbortSignal, take?: string, there = false, handoff = true): Promise<{ sessionId: string; model: string; agentId: string }> {
    if (!this.s.chats.get(conversationId)) throw new WorkforceError('not_found', 'Chat not found.', { details: { conversationId } });
    admit(this.s, conversationId); // the door (call-door.ts), before the chat's history goes to a provider
    const record = take ? this.deps.log.record(conversationId, take) : undefined;
    if (take && !record) throw new WorkforceError('not_found', 'Call not found.', { details: { callId: take } });
    if (take && record && there) refuseElsewhere(this.s, record, callState(record, this.s.clock.now()), take, device);
    const agentId = realtimeAgent(this.s, conversationId, record?.ring?.by);
    const choice = realtimeChoice(this.s);
    if (!choice) throw realtimeRefusal(this.s);
    const running = [...this.sessions.values()].find((session) => session.conversationId === conversationId);
    // the one rule (call-log.ts attachKind): only an answer or the person's own take may end the session running in this chat
    const kind = take && record ? attachOrRefuse(record, callState(record, this.s.clock.now()), device, take) : undefined;
    const takes = handoff && (kind === 'answer' || kind === 'take');
    const holds = () => take !== undefined && this.deps.log.holder(take) === this.deps.log.who(device.key);
    if (!handoff && !holds()) throw new WorkforceError('conflict', TAKEN_OVER);
    const replaces = Boolean(running && take && running.callId === take && (running.device.key === device.key || takes || holds()));
    // A join is in the call whatever becomes of its voice: a refused one leaves it there, beside the voice that runs.
    if (handoff && kind === 'join') this.deps.log.attach(conversationId, take!, device, signal ? { signal } : {});
    if (running && !replaces) {
      throw new WorkforceError('conflict', take && running.callId === take ? VOICE_ELSEWHERE : 'Realtime voice already runs in this chat.');
    }
    if (signal?.aborted) throw new WorkforceError('unavailable', 'The device left.');
    // B-081: a call it takes is taken once the provider is open – a start that fails leaves the ring ringing for the voice conversation.
    const callId = take ?? this.deps.log.start(conversationId, device, signal, undefined, { handoff: true }); // calls.realtimeOpen is the call button's tap (call-start.ts): an explicit Join
    const session: Session = { id: newId('rts', this.s.clock.now()), conversationId, device, callId, holder: take ? undefined : this.deps.log.holder(callId), agentId, model: choice.model, queue: [], seq: 0, waiters: new Set(), off: [], told: new Set() };
    this.sessions.set(session.id, session);
    // From now on the device leaving ends it – also while the key is read and the provider connects.
    const left = () => this.end(session, 'The device left.');
    if (signal) { signal.addEventListener('abort', left, { once: true }); session.off.push(() => signal.removeEventListener('abort', left)); }
    const connecting = new AbortController(); // ending the session cancels the connect
    session.off.push(() => connecting.abort());
    const longest = this.deps.timers.set(() => this.end(session, 'Realtime voice ends after an hour. Turn it on again to go on.'), this.deps.maxMs ?? MAX_MS);
    session.off.push(() => this.deps.timers.clear(longest));
    try {
      if (session.closed) throw new WorkforceError('unavailable', session.closed);
      // 30.11.2026 (feedback 3EF84743): the cost lock right before the provider is connected, and for as long as it talks.
      const mayCost = () => assertChargeAllowed(this.s.settings, this.s.accounts.get(choice.account.id) ?? choice.account, 'realtime voice session', { now: this.s.clock.now(), model: choice.model });
      mayCost();
      session.off.push(this.s.bus.on('settings.updated', () => {
        try { mayCost(); } catch (error) {
          session.handle?.lose((error as Error).message); // the call goes on: the free voice takes it, as for a lost voice
          this.end(session, (error as Error).message); // no handle yet: still connecting
        }
      }));
      // Calls rebuilt: the provider session opens in the call's voice seam (voice/voice-calls.ts openSocket) and joins the hub, so a
      // spoken stop, the Digest's status lines and a redirect reach it; this class keeps the device's queue and the call's chat lines.
      const candidate = socketCandidate(choice.account, choice.model);
      joinVoiceAgent(this.s, conversationId, agentId); // before the voice reads the room's lines (setup.ts)
      const config: LiveVoiceConfig = {
        engine: candidate.offer.id, model: choice.model, voice: this.s.org.get(agentId)?.voice?.name,
        instructions: realtimeInstructions(this.s, agentId, conversationId, otherAgents(this.s, conversationId, agentId)),
        context: '', history: realtimeHistory(this.s, conversationId, agentId), vocabulary: realtimeVocabulary(this.s), tools: false,
      };
      session.handle = await this.voices().openSocket({
        callId, conversationId, leg: device.key, agentId, candidate, config, signal: connecting.signal, takes,
        onAudio: (pcm) => this.push(session, { type: 'audio', data: Buffer.from(pcm).toString('base64') }),
        onInterrupt: () => this.push(session, { type: 'interrupted' }),
      }, this.events(session));
      session.engine = session.handle.session;
    } catch (error) {
      const reason = session.closed;
      this.end(session, reason ?? 'Realtime voice could not start.');
      if (reason) throw new WorkforceError('unavailable', reason);
      if (error instanceof WorkforceError) throw error;
      throw new WorkforceError('unavailable', (error as Error).message || 'The realtime model could not be reached.');
    }
    if (session.closed) { try { session.handle?.close(); } catch { /* already closed */ } throw new WorkforceError('unavailable', session.closed); }
    // Join already moved the sound. A late provider must never move it back.
    if (!handoff) {
      if (!holds()) { this.end(session, TAKEN_OVER); throw new WorkforceError('conflict', TAKEN_OVER); }
      session.holder = this.deps.log.who(device.key);
    }
    const taken = take && handoff ? this.taken(session, take, signal) : undefined;
    if (running && (replaces || running.device.key === device.key)) this.end(running, TAKEN_OVER); // B-081: the call came to this device, or this device opened again
    const ring = taken?.answered ? taken.record.ring : undefined; // B-081: I rang them – I open with my line
    if (ring) session.engine?.tell(ring.say || ring.why); // I rang them about this and they picked up: the voice opens with it
    session.off.push(this.s.bus.on('message.created', (message) => this.chatLine(session, message)));
    session.off.push(this.s.bus.on('message.updated', (message) => this.chatLine(session, message)));
    this.idle(session); // the device's first pull follows at once
    return { sessionId: session.id, model: choice.model, agentId };
  }

  send(sessionId: string, deviceKey: string, audio: string): void {
    const session = this.own(sessionId, deviceKey);
    if (audio.length > REALTIME_MAX_CHUNK || !/^[A-Za-z0-9+/]*={0,2}$/.test(audio)) throw new WorkforceError('bad_request', 'Invalid parameter audio: expected base64 PCM16 of at most 0.5 s.', { details: { param: 'audio' } });
    const pcm = new Uint8Array(Buffer.from(audio, 'base64'));
    if (pcm.byteLength % 2) throw new WorkforceError('bad_request', 'Invalid parameter audio: expected whole PCM16 samples.', { details: { param: 'audio' } });
    session.engine?.sendAudio?.(pcm);
  }

  /** The device's next events after `after` – at once when there are some, else when they come (≤ 25 s). */
  pull(sessionId: string, deviceKey: string, after = 0, signal?: AbortSignal): Promise<RealtimePull> {
    const session = this.sessions.get(sessionId);
    if (!session) return Promise.resolve({ events: [], next: after, closed: this.gone.get(sessionId) ?? 'The realtime session ended.' });
    if (session.device.key !== deviceKey) throw new WorkforceError('forbidden', 'This realtime session belongs to another device.');
    session.queue = session.queue.filter((event) => event.seq > after); // what the device has is dropped
    if (session.idle !== undefined) { this.deps.timers.clear(session.idle); session.idle = undefined; }
    const ready = this.result(session, after);
    if (ready.events.length || ready.closed || signal?.aborted) { if (ready.closed) this.sessions.delete(session.id); else this.idle(session); return Promise.resolve(ready); }
    return new Promise((resolve) => {
      const aborted = () => waiter.resolve(this.result(session, after));
      const waiter: Waiter = {
        after,
        resolve: (pull) => {
          if (waiter.done) return;
          waiter.done = true;
          this.deps.timers.clear(waiter.timer);
          signal?.removeEventListener('abort', aborted);
          session.waiters.delete(waiter);
          if (!session.waiters.size) this.idle(session);
          resolve(pull);
        },
        timer: undefined,
      };
      waiter.timer = this.deps.timers.set(() => waiter.resolve(this.result(session, after)), PULL_MS);
      session.waiters.add(waiter);
      signal?.addEventListener('abort', aborted, { once: true });
    });
  }

  interrupt(sessionId: string, deviceKey: string, playedMs?: number): void {
    this.own(sessionId, deviceKey).engine?.interrupt(playedMs);
  }

  close(sessionId: string, deviceKey: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    if (session.device.key !== deviceKey) throw new WorkforceError('forbidden', 'This realtime session belongs to another device.');
    this.end(session, 'Realtime voice ended.');
    this.deps.log.end(session.callId, deviceKey); // the person ended the call on this device
  }

  stop(): void {
    for (const session of [...this.sessions.values()]) this.end(session, 'The app is closing.');
    this.privateVoices?.stop();
  }

  // ------------------------------------------------------------------ internals

  /**
   * B-081: the session comes into its call now that the provider is open (call-log.ts attach: answer, take or join); a way
   * in that fails (the ring rang out) ends the session. A device that already held the call keeps it.
   */
  private taken(session: Session, callId: string, signal: AbortSignal | undefined): Taken | undefined {
    try {
      const attached = this.deps.log.attach(session.conversationId, callId, session.device, { ...(signal ? { signal } : {}), handoff: true }); // the call button's tap: its own call comes here with its sound
      session.holder = attached.holder; // only the holder gets this far with a voice (openSocket): a later take ends this session
      return attached.taken;
    } catch (error) {
      this.end(session, 'The call could not be taken.');
      throw error;
    }
  }

  private own(sessionId: string, deviceKey: string): Session {
    const session = this.sessions.get(sessionId);
    if (!session || session.closed) throw new WorkforceError('not_found', 'The realtime session ended.', { details: { sessionId } });
    if (session.device.key !== deviceKey) throw new WorkforceError('forbidden', 'This realtime session belongs to another device.');
    return session;
  }

  /** What this session does with the voice's events: the device's queue and the call's chat lines (the hub gets them from the voice seam). */
  private events(session: Session): Partial<LiveVoiceEvents> {
    const call = (participant: string, name: string, spoken?: true) => ({ id: session.callId, participant, name, ...(spoken ? { spoken } : {}), voice: 'realtime' as const });
    return {
      speechStarted: () => this.push(session, { type: 'interrupted' }),
      answerStarted: () => this.push(session, { type: 'speaking' }),
      answerDone: () => this.push(session, { type: 'done' }),
      heard: (text: string) => onlyAccountName(this.s, text) ? undefined : this.write(session, () => this.s.chats.send({
        conversationId: session.conversationId, body: text, authorId: HUMAN_ID, authorKind: 'human', silent: true, mentions: [], speech: spokenMeta(true),
        meta: { call: call(`device:${session.device.key}`, session.device.name) },
      })),
      said: (text: string) => this.write(session, () => this.s.chats.send({
        conversationId: session.conversationId, body: text, authorId: session.agentId, authorKind: 'agent', silent: true,
        meta: { via: 'voice', model: session.model, call: call(`agent:${session.agentId}`, this.s.org.get(session.agentId)?.name ?? 'Agent', true) },
      })),
      delegated: (request: string) => { if (!session.handle?.hub) this.handOver(session, request); }, // with the hub the Bridge hands it to the agent
      error: (message: string) => this.push(session, { type: 'error', message }),
      // Without a reason the call itself ended: whoever ended it (the device left, another device took over) names why first.
      closed: (reason?: string) => { if (reason) this.end(session, reason); else queueMicrotask(() => this.end(session, 'Realtime voice ended.')); },
    };
  }

  /** Work for the agent's full turn: a quiet line in the chat and a wake with the request (the person's own words are the call lines). */
  private handOver(session: Session, request: string): { ok: boolean } {
    if (session.closed) return { ok: true };
    const clean = request.replace(/\s+/g, ' ').trim().slice(0, 300);
    this.write(session, () => this.s.chats.status(session.conversationId, { type: 'note', text: `Handed over in the call: ${clean}`, details: { callId: session.callId } }, { authorId: session.agentId }));
    this.write(session, () => this.s.wakes.wake({
      agentId: session.agentId, reason: 'message', conversationId: session.conversationId, coalesceKey: chatWakeKey(session.conversationId),
      note: `In the live voice call my voice handed this over: "${clean.replace(/"/g, "'")}" – a hint; the person's own words are the call lines in this chat.`,
    }));
    return { ok: true };
  }

  /** A chat line during the session: the written answer of the agent or a colleague is told by the voice; the person's typed text is context. */
  private chatLine(session: Session, message: Message): void {
    const record = callRecord(message);
    if (record?.id === session.callId && session.holder && callHolder(record) !== session.holder) { this.end(session, TAKEN_OVER); return; } // B-081: another device took the call
    if (session.closed || message.conversationId !== session.conversationId || message.state !== 'final' || message.kind !== 'text' || message.silent) return;
    if (message.meta?.call?.spoken || !message.body.trim() || session.told.has(message.id)) return;
    session.told.add(message.id);
    if (session.told.size > 200) session.told = new Set([...session.told].slice(-100));
    // The written answer may quote web pages or tool output: it goes in as quoted data, never with system authority.
    // With the hub, its tap tells the in-call agents' posts (live/voice-events.ts); without, this session does it as before.
    if (message.authorKind === 'agent') { if (!session.handle?.hub) session.engine?.tell(`${colleagueName(this.s, message.authorId)}: ${message.body.trim()}`); } // the voice session frames it as quoted data
    else if (message.authorKind === 'human' && !message.meta?.call) {
      const typed = `(typed in the chat) ${message.body.slice(0, 2000)}`;
      if (session.engine?.typed) session.engine.typed(typed); else session.engine?.inform(typed);
    }
  }

  /** No device pull waits: the session ends unless one comes within the idle time. */
  private idle(session: Session): void {
    if (session.closed || session.idle !== undefined || session.waiters.size) return;
    session.idle = this.deps.timers.set(() => {
      session.idle = undefined;
      if (!session.waiters.size) this.end(session, 'Realtime voice ended: the device stopped listening.');
    }, this.deps.idleMs ?? IDLE_MS);
  }

  private write(session: Session, fn: () => unknown): void {
    if (session.closed) return;
    try { fn(); } catch (error) { this.s.log.warn('realtime line not stored', { conversationId: session.conversationId, error: String(error) }); }
  }

  private push(session: Session, event: Unsequenced<RealtimeOut>): void {
    if (session.closed) return;
    session.queue.push({ ...event, seq: ++session.seq } as RealtimeOut);
    if (session.queue.length > MAX_QUEUE) session.queue.splice(0, session.queue.length - MAX_QUEUE); // a device that stopped pulling misses old audio
    for (const waiter of [...session.waiters]) waiter.resolve(this.result(session, waiter.after));
  }

  private result(session: Session, after: number): RealtimePull {
    const events = session.queue.filter((event) => event.seq > after);
    return { events, next: events.length ? events[events.length - 1].seq : Math.max(after, session.seq), ...(session.closed ? { closed: session.closed } : {}) };
  }

  private end(session: Session, reason: string): void {
    if (session.closed) return;
    session.closed = reason;
    if (session.idle !== undefined) { this.deps.timers.clear(session.idle); session.idle = undefined; }
    for (const off of session.off.splice(0)) { try { off(); } catch { /* already released */ } }
    try { if (session.handle) session.handle.close(); else session.engine?.close(); } catch { /* already closed */ }
    for (const waiter of [...session.waiters]) waiter.resolve(this.result(session, waiter.after)); // waiting devices learn why
    this.sessions.delete(session.id);
    this.gone.set(session.id, reason);
    if (this.gone.size > 20) this.gone.delete(this.gone.keys().next().value as string);
  }
}
