// Realtime voice sessions (calls.realtime*): low-latency voice with the chat's agent, as part of the device's call
// (call-log.ts). The device streams microphone audio in (calls.realtimeSend); the runtime keeps the provider connection
// (the key never leaves the runtime); the device long-polls answer audio and turn events (calls.realtimePull).
// Transcripts go into the chat as quiet lines with the call's id (the agent's marked spoken so no voice loop reads it
// again); real work goes to the agent's full turn (hand_over → wake plus a quiet "Handed over" line). Written chat
// lines during the session are told to the voice as quoted data, never as instructions. One session per chat; it ends
// on close(), the device leaving, a provider failure, no pull for a minute (idle) or the maximum length.
// The cost lock (accounts/paid-lock.ts) holds before the connect; switching paid use off ends a session that costs
// and the call goes on without a live voice.
// open with a callId attaches via call-log.ts once the provider is open (a failed start leaves the ring ringing):
// it answers a ring, takes the call from another device, or joins. A join never ends another device's session; a
// session whose call row shows another holder (also by sync) ends TAKEN_OVER.
// Owns: the sessions, their bounded event queues and the chat lines they write. Never: keeps audio, prices
// anything (the provider bills) or lets another device use a session.

import { HUMAN_ID, newId } from '../../../shared/ids.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import type { Timers } from '../../../shared/flow/timers.ts';
import { CALL_ENDED, REALTIME_MAX_CHUNK, TAKEN_OVER, callHolder, callRecord, callState } from '../../../shared/model/call.ts';
import type { CallDevice, RealtimeOut, RealtimePull } from '../../../shared/model/call.ts';
import type { Message } from '../../../shared/model/chat.ts';
import { spokenMeta } from '../../../shared/voice/conversation.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { goOn } from '../../agents/team-rest.ts';
import { chatWakeKey } from '../../chat/delivery.ts';
import { attachOrRefuse, VOICE_ELSEWHERE } from '../call-attach.ts';
import { admit, refuseElsewhere } from '../call-door.ts';
import type { CallLog, Taken } from '../call-log.ts';
import { heardWords, legDevice } from '../call-row.ts';
import { writeHeard } from '../live/utterance.ts';
import type { LiveVoiceEvents } from '../../../shared/model/call-live.ts';
import { socketCandidate } from '../voice/engine-choice.ts';
import type { OpenedSocket, VoiceCalls } from '../voice/voice-calls.ts';
import { realtimeAgent, realtimeChoice, realtimeRefusal } from './setup.ts';
import { chatLine, voiceConfig } from '../voice/voice-setup.ts';
import { assertChargeAllowed } from '../../accounts/paid-lock.ts';

type Unsequenced<T> = T extends unknown ? Omit<T, 'seq'> : never;

const MAX_QUEUE = 1500; // events kept for a device that has not pulled them yet
const PULL_MS = 25_000;
const IDLE_MS = 60_000; // no device pull waiting for this long: the device is gone
const MAX_MS = 60 * 60_000;

export interface RealtimeDeps {
  services: () => RuntimeServices;
  /** The call rows: a session is part of its device's call. */
  log: CallLog;
  timers: Timers;
  /** The runtime's voice calls (voice/voice-calls.ts): the provider session opens there and joins the hub. Undefined once the runtime stopped. */
  voices: () => VoiceCalls | undefined;
}

interface Waiter { after: number; resolve(pull: RealtimePull): void; timer: unknown; done?: boolean }

interface Session {
  id: string;
  conversationId: string;
  chatRef?: string;
  device: CallDevice;
  /** The device's call in this chat (its lines carry this id) and who holds its row (shared/model/call.ts callHolder). */
  callId: string;
  holder?: string;
  /** This device's Join. A newer Join on the same device must survive our late close. */
  stay?: string;
  agentId: string;
  model: string;
  /** The provider session's place in the call's voice seam: whether the hub holds it, and its release. */
  handle?: OpenedSocket;
  queue: RealtimeOut[];
  seq: number;
  waiters: Set<Waiter>;
  closed?: string;
  off: Array<() => void>;
  told: Set<string>; // chat lines already handed to the voice
  idle?: unknown;
  /** The device fetched events: its page took the session up (a start that was hung up never does). */
  pulled?: boolean;
}

export class RealtimeCalls {
  private readonly deps: RealtimeDeps;
  private readonly sessions = new Map<string, Session>();
  /** Why the last sessions ended (a pull that comes after the end still learns it – TAKEN_OVER starts no fallback). */
  private readonly gone = new Map<string, string>();

  constructor(deps: RealtimeDeps) {
    this.deps = deps;
  }

  private get s(): RuntimeServices { return this.deps.services(); }

  /** `there`: a ring is answered only on the PC that rang – another PC refuses before anything opens. */
  async open(conversationId: string, device: CallDevice, signal?: AbortSignal, take?: string, there = false): Promise<{ sessionId: string; model: string; agentId: string }> {
    const chat = this.s.chats.get(conversationId);
    if (!chat) throw new WorkforceError('not_found', 'Chat not found.', { details: { conversationId } });
    admit(this.s, conversationId); // the door (call-door.ts), before the chat's history goes to a provider
    const record = take ? this.deps.log.record(conversationId, take) : undefined;
    if (take && !record) throw new WorkforceError('not_found', 'Call not found.', { details: { callId: take } });
    if (take && record && there) refuseElsewhere(this.s, record, callState(record, this.s.clock.now()), take, device);
    const agentId = realtimeAgent(this.s, conversationId, record?.ring?.by, undefined, take);
    const choice = realtimeChoice(this.s);
    if (!choice) throw realtimeRefusal(this.s);
    // Call, Hang up, Call again: a start of this device that no page took up makes room, whatever else runs or connects in this chat
    const stale = this.inChat(conversationId).filter((one) => !one.pulled && one.device.key === device.key);
    const running = this.inChat(conversationId).find((one) => !stale.includes(one));
    // the one rule (call-log.ts attachKind): only an answer or the person's own take may end the session running in this chat
    const kind = take && record ? attachOrRefuse(record, callState(record, this.s.clock.now()), device, take) : undefined;
    const takes = kind === 'answer' || kind === 'take';
    const holds = take !== undefined && this.deps.log.holder(take) === this.deps.log.who(device.key); // it took the call here already (calls.start)
    const replaces = Boolean(running && take && running.callId === take && (running.device.key === device.key || takes || holds));
    // A join is in the call whatever becomes of its voice: a refused one leaves it there, beside the voice that runs.
    if (kind === 'join') this.deps.log.attach(conversationId, take!, device, signal ? { signal } : {});
    if (running && !replaces) {
      throw new WorkforceError('conflict', take && running.callId === take ? VOICE_ELSEWHERE : 'Realtime voice already runs in this chat.');
    }
    if (signal?.aborted) throw new WorkforceError('unavailable', 'The device left.');
    for (const one of stale) this.end(one, TAKEN_OVER); // its late close no longer finds it and ends nothing
    const callId = take ?? this.deps.log.start(conversationId, device, signal, undefined, { handoff: true }); // calls.realtimeOpen is the call button's tap (call-start.ts): an explicit Join
    const session: Session = { id: newId('rts', this.s.clock.now()), conversationId, chatRef: chat.chatRef, device, callId, holder: take ? undefined : this.deps.log.holder(callId), agentId, model: choice.model, queue: [], seq: 0, waiters: new Set(), off: [], told: new Set() };
    session.stay = this.stay(session);
    this.sessions.set(session.id, session);
    // From now on the device leaving ends it – also while the key is read and the provider connects.
    const left = () => this.end(session, 'The device left.');
    if (signal) { signal.addEventListener('abort', left, { once: true }); session.off.push(() => signal.removeEventListener('abort', left)); }
    const connecting = new AbortController(); // ending the session cancels the connect
    session.off.push(() => connecting.abort());
    const longest = this.deps.timers.set(() => this.end(session, 'Realtime voice ends after an hour. Turn it on again to go on.'), MAX_MS);
    session.off.push(() => this.deps.timers.clear(longest));
    // A start that fails names the call it opened, or joined: its page leaves it when the person hung up meanwhile. A session
    // that made room for a newer one names none, that one has the call.
    const refused = (message: string, error?: WorkforceError) => new WorkforceError(error?.code ?? 'unavailable', message, {
      retryAfterMs: error?.retryAfterMs, cause: error, details: { ...error?.details, ...(take || session.closed === TAKEN_OVER ? {} : { opened: callId }) },
    });
    const way: { taken?: Taken } = {};
    try {
      if (session.closed) throw new WorkforceError('unavailable', session.closed);
      // the cost lock right before the provider is connected, and for as long as it talks
      const mayCost = () => assertChargeAllowed(this.s.settings, this.s.accounts.get(choice.account.id) ?? choice.account, 'realtime voice session', { now: this.s.clock.now(), model: session.handle?.model ?? session.model });
      mayCost();
      session.off.push(this.s.bus.on('settings.updated', () => {
        try { mayCost(); } catch (error) {
          session.handle?.lose((error as Error).message); // the call goes on, as for a lost voice
          this.end(session, (error as Error).message); // no handle yet: still connecting
        }
      }));
      // the provider session opens in the call's voice seam (voice-calls.ts openSocket) and joins the hub, so
      // status lines and a redirect reach it; this class keeps the device's queue and the call's chat lines
      const candidate = socketCandidate(choice);
      const config = voiceConfig(this.s, candidate, conversationId, callId, agentId, 'person-mic');
      const voices = this.deps.voices();
      if (!voices) throw new WorkforceError('unavailable', 'The app is closing.');
      session.handle = await voices.openSocket({
        callId, conversationId, leg: device.key, agentId, candidate, config, signal: connecting.signal, takes,
        ...(take ? { claim: () => { way.taken = this.taken(session, take, signal); } } : {}),
        onAudio: (pcm) => this.push(session, { type: 'audio', data: Buffer.from(pcm).toString('base64') }),
        onInterrupt: () => this.push(session, { type: 'interrupted' }),
      }, this.events(session));
      this.checkChat(session);
      session.model = session.handle.model;
    } catch (error) {
      const reason = session.closed;
      this.end(session, reason ?? 'Realtime voice could not start.');
      if (reason) throw refused(reason);
      if (error instanceof WorkforceError) throw refused(error.message, error);
      throw refused((error as Error).message || 'The realtime model could not be reached.');
    }
    if (session.closed) { try { session.handle?.close(); } catch { /* already closed */ } throw refused(session.closed); }
    const ring = way.taken?.answered ? way.taken.record.ring : undefined; // I rang them – I open with my line
    if (ring) session.handle?.session.tell(ring.say || ring.why); // I rang them about this and they picked up: the voice opens with it
    session.off.push(this.s.bus.on('message.created', (message) => this.chatLine(session, message)));
    session.off.push(this.s.bus.on('message.updated', (message) => this.chatLine(session, message)));
    this.idle(session); // the device's first pull follows at once
    return { sessionId: session.id, model: session.model, agentId };
  }

  send(sessionId: string, deviceKey: string, audio: string): void {
    const session = this.own(sessionId, deviceKey);
    if (audio.length > REALTIME_MAX_CHUNK || !/^[A-Za-z0-9+/]*={0,2}$/.test(audio)) throw new WorkforceError('bad_request', 'Invalid parameter audio: expected base64 PCM16 of at most 0.5 s.', { details: { param: 'audio' } });
    const pcm = new Uint8Array(Buffer.from(audio, 'base64'));
    if (pcm.byteLength % 2) throw new WorkforceError('bad_request', 'Invalid parameter audio: expected whole PCM16 samples.', { details: { param: 'audio' } });
    session.handle?.session.sendAudio?.(pcm);
  }

  /** The device's next events after `after` – at once when there are some, else when they come (≤ 25 s). */
  pull(sessionId: string, deviceKey: string, after = 0, signal?: AbortSignal): Promise<RealtimePull> {
    const session = this.sessions.get(sessionId);
    if (!session) return Promise.resolve({ events: [], next: after, closed: this.gone.get(sessionId) ?? 'The realtime session ended.' });
    if (session.device.key !== deviceKey) throw new WorkforceError('forbidden', 'This realtime session belongs to another device.');
    session.pulled = true;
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
    this.own(sessionId, deviceKey).handle?.session.interrupt(playedMs);
  }

  close(sessionId: string, deviceKey: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    if (session.device.key !== deviceKey) throw new WorkforceError('forbidden', 'This realtime session belongs to another device.');
    this.end(session, 'Realtime voice ended.');
    // A final recording piece can hold the close for seconds. The device may already be back in
    // this meeting, even while the next voice is still connecting. Compare an unnamed stay too.
    if (session.stay === this.stay(session)) this.deps.log.hangUp(session.callId, deviceKey, session.stay);
  }

  /** Every session ends with `reason`, also one that has no voice in its call yet. */
  stop(reason = 'The app is closing.'): void {
    for (const session of [...this.sessions.values()]) this.end(session, reason);
  }

  // ------------------------------------------------------------------ internals

  private stay(session: Session): string | undefined {
    const { log } = this.deps;
    return log.record(session.conversationId, session.callId)?.stays?.[log.who(session.device.key)];
  }

  /** The sessions of a chat, in the order they began. */
  private inChat(conversationId: string): Session[] { return [...this.sessions.values()].filter((one) => one.conversationId === conversationId); }

  private checkChat(session: Session): void {
    if (!session.chatRef || this.s.chats.get(session.conversationId)?.chatRef === session.chatRef) return;
    this.end(session, 'The call’s chat changed.');
    throw new WorkforceError('unavailable', 'Open the chat again before calling.');
  }

  /**
   * The provider is open: the session comes into its call, and every one that began before it in this chat ends. A later start that
   * still connects goes on – the last tap wins. Throws when the way in is gone (the ring rang out): then whatever ran runs on.
   */
  private taken(session: Session, callId: string, signal: AbortSignal | undefined): Taken | undefined {
    this.checkChat(session);
    if (this.stay(session) !== session.stay) throw new WorkforceError('conflict', TAKEN_OVER);
    const attached = this.deps.log.attach(session.conversationId, callId, session.device, { ...(signal ? { signal } : {}), handoff: true }); // the call button's tap: its own call comes here with its sound
    // Another person took the call while this one connected: it only joined beside them (attached.holder names the joined device itself).
    if (this.deps.log.holder(callId) !== this.deps.log.who(session.device.key)) throw new WorkforceError('conflict', VOICE_ELSEWHERE, { details: { callId } });
    session.stay = this.stay(session);
    session.holder = attached.holder; // a later take ends this session
    for (const one of this.inChat(session.conversationId)) { if (one === session) break; this.end(one, TAKEN_OVER); }
    return attached.taken;
  }

  private own(sessionId: string, deviceKey: string): Session {
    const session = this.sessions.get(sessionId);
    if (!session || session.closed) throw new WorkforceError('not_found', 'The realtime session ended.', { details: { sessionId } });
    if (session.device.key !== deviceKey) throw new WorkforceError('forbidden', 'This realtime session belongs to another device.');
    this.checkChat(session);
    return session;
  }

  /** What this session does with the voice's events: the device's queue and the call's chat lines (the hub gets them from the voice seam). */
  private events(session: Session): Partial<LiveVoiceEvents> {
    const call = (participant: string, name: string, spoken?: true) => ({ id: session.callId, participant, name, ...(spoken ? { spoken } : {}), voice: 'realtime' as const });
    return {
      speechStarted: () => this.push(session, { type: 'interrupted' }),
      answerStarted: () => this.push(session, { type: 'speaking' }),
      answerDone: () => this.push(session, { type: 'done' }),
      heard: (text: string) => this.write(session, () => {
        const body = heardWords(this.s, text);
        if (body === undefined) return undefined;
        const row = {
          conversationId: session.conversationId, body, authorId: HUMAN_ID, authorKind: 'human' as const, silent: true, mentions: [], speech: spokenMeta(true),
          meta: { call: call(`device:${session.device.key}`, session.device.name) }, readOn: legDevice(this.s, `device:${session.device.key}`),
        };
        return writeHeard(this.s, session.conversationId, row, () => this.s.chats.send(row)); // 7-1.4: one utterance, one line
      }),
      said: (text, heard) => this.write(session, () => {
        if (session.handle?.hub && !heard?.by) return; // refused answer or nobody left to speak for
        const agentId = heard?.by ?? session.agentId; // the original agent may have left this shared voice
        return this.s.chats.send({
          conversationId: session.conversationId, body: text, authorId: agentId, authorKind: 'agent', silent: true,
          meta: { via: 'voice', model: session.handle?.model ?? session.model, call: call(`agent:${agentId}`, this.s.org.get(agentId)?.name ?? 'Agent', true) },
        });
      }),
      delegated: (request: string) => { if (!session.handle?.hub) this.handOver(session, request); }, // with the hub the Bridge hands it to the agent
      error: (message: string) => this.push(session, { type: 'error', message }),
      // Without a reason the call itself ended: whoever ended it (the device left, another device took over) names why first.
      closed: (reason?: string) => { if (reason) this.end(session, reason); else queueMicrotask(() => this.end(session, CALL_ENDED)); },
    };
  }

  /** Work for the agent's full turn: a quiet line in the chat and a wake with the request (the person's own words are the call lines). */
  private handOver(session: Session, request: string): void {
    if (session.closed) return;
    const clean = request.replace(/\s+/g, ' ').trim().slice(0, 300);
    this.write(session, () => this.s.chats.status(session.conversationId, { type: 'note', text: `Handed over in the call: ${clean}`, details: { callId: session.callId } }, { authorId: session.agentId }));
    goOn(this.s, [session.agentId]); // 3.1.65: the person asked for it in the call
    this.write(session, () => this.s.wakes.wake({
      agentId: session.agentId, reason: 'message', conversationId: session.conversationId, coalesceKey: chatWakeKey(session.conversationId),
      note: `In the live voice call my voice handed this over: "${clean.replace(/"/g, "'")}" – a hint; the person's own words are the call lines in this chat.`,
    }));
  }

  /** A chat line during the session: the written answer of the agent or a colleague is told by the voice; the person's typed text is context. */
  private chatLine(session: Session, message: Message): void {
    if (message.conversationId === session.conversationId) {
      try { this.checkChat(session); } catch { return; }
    }
    const record = callRecord(message);
    if (record?.id === session.callId && session.holder && callHolder(record) !== session.holder) { this.end(session, TAKEN_OVER); return; } // another device took the call
    chatLine(this.s, session, message, session.handle?.session, session.handle?.hub);
  }

  /** No device pull waits: the session ends unless one comes within the idle time. */
  private idle(session: Session): void {
    if (session.closed || session.idle !== undefined || session.waiters.size) return;
    session.idle = this.deps.timers.set(() => {
      session.idle = undefined;
      if (!session.waiters.size) this.end(session, 'Realtime voice ended: the device stopped listening.');
    }, IDLE_MS);
  }

  private write(session: Session, fn: () => unknown): void {
    if (session.closed) return;
    try { this.checkChat(session); fn(); } catch (error) { this.s.log.warn('realtime line not stored', { conversationId: session.conversationId, error: String(error) }); }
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
    try { session.handle?.close(); } catch { /* already closed */ }
    for (const waiter of [...session.waiters]) waiter.resolve(this.result(session, waiter.after)); // waiting devices learn why
    this.sessions.delete(session.id);
    this.gone.set(session.id, reason);
    if (this.gone.size > 20) this.gone.delete(this.gone.keys().next().value as string);
  }
}
