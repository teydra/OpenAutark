// Calls rebuilt (workspace DESIGN.md 07.12.2026 §5.2, package P4): the call's one voice session – whatever voice speaks.
// Every voice a call can run on is an engine behind the seam (shared/model/call-live.ts LiveVoiceEngine, built in
// voice-engines.ts engineFor) and its session is attached to the live hub, so the Digest's status lines, the agents'
// posts and a redirect reach the voice actually speaking:
//   – WebRTC (codex-live, gpt-live): a media leg – a device's RTCPeerConnection (calls.voiceOffer) or the Audio Port's runtime
//     leg – hands its SDP offer for a running call (connect); the engines are tried in Auto's order (engine-choice.ts), the
//     provider call is created with the runtime's credential, the answer SDP goes back and the sideband is held until the
//     call ends. A failed engine falls to the next with one note in the chat; none left → one line to connect an account.
//   – socket (gpt-realtime, gemini-live): the device's realtime session (realtime/session.ts) opens its provider session here
//     (openSocket); the device keeps the audio queue and the call's chat lines, the hub gets the session.
// What the session hears, says and hands over goes to the hub (liveHubOf → attachVoice), which stores a WebRTC voice's lines
// in the chat (live/voice-events.ts); without a hub nothing is stored and the agents' written answers are still told by the
// voice. An interrupt (an answer out of turn, live/mouths.ts) cuts the voice at the leg (the port's leg drops it, a device hears calls.voiceControl, a socket
// call's device gets an 'interrupted' event). ≤ PLAN_LIVE_PER_LOGIN live calls per ChatGPT login; a paid engine ends when the cost
// lock closes; a forgotten WebRTC call ends by itself (call-limits.ts). One place decides which voice a call runs on: candidates()
// (engine-choice.ts); a live voice that ends while its call goes on – lost, or paid use switched off – ends with one line. A leg that is not the person's own audio gets the guarded voice of outside-leg.ts.
// M-1 (REVIEW H1): a call holds several sessions – its shared voice (key SHARED_VOICE, today's only one) and an agent's own
// mouth under its id (connect {agentId}). A new leg without agentId still replaces them all; a mouth replaces only itself;
// a mouth that ends ends alone – only the shared voice's end ends the device's leg (VOICE_ENDED).
// F3: a mouth is a plan voice, at most MAX_MOUTHS beside the shared one, in a voice of its own; every end of one is told to
// its device (MOUTH open: false) unless a new offer replaced it, and the shared voice's end ends them all.
// Mute watchdog (voice-renew.ts): a WebRTC session that started no answer MUTE_MS after a tell is mute. The shared voice is
// renewed – its leg offers again (VOICE_RENEW → calls.voiceOffer {renew}); hub, listeners and lines keep the same session
// object. No new offer in RENEW_MS, or renewals used up: the voice ends with one line. A mute mouth is closed, never renewed (08.12.2026). The voice may end its call by itself: hang-up.ts finds the moment, voice-leaves.ts says what ends.
// Owns: the voice sessions per call, their per-login count and their fallback order. Never: tokens or keys beyond the engine's open(), audio (it runs on the leg).

import { WorkforceError } from '../../../shared/errors.ts';
import type { StopSignal } from '../../../shared/flow/pending.ts';
import { ARRIVAL, MIC_LOUD, MOUTH, OUTPUT_CUT, PHONE_SOUND, PHONE_SOUND_KEYS, PLAYBACK, SHARED_VOICE, VOICE_ENDED, VOICE_LEFT, VOICE_RENEW, type MouthControl, type VoiceMouth, type AudioSource, type CallLiveState, type LiveVoiceConfig, type LiveVoiceEngine, type LiveVoiceEvents, type LiveVoiceSession, type VoiceEngineId, type VoiceEngineOffer, personSource } from '../../../shared/model/call-live.ts';
import { AUDIO_PORT_LEG } from '../../../shared/model/call.ts';
import { PERSON_CAN_ACT, fallbackLine } from '../../../shared/model/voice-line.ts';
import type { Message } from '../../../shared/model/chat.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { VOICE_ELSEWHERE } from '../call-attach.ts';
import { withinPlan } from '../../accounts/paid-lock.ts';
import { RefusedModels } from '../realtime/newest.ts';
import { whileHere } from '../../devices/removed-here.ts';
import { realTimers, type Timers } from '../../flow/timers.ts';
import { CallLimits, type MeetingSeat } from './call-limits.ts';
import { HangUps } from './hang-up.ts';
import { guardOutside, outsideRequest, ownerName } from './outside-leg.ts';
import { Parting } from './parting.ts';
import { answerBegins, answerEnds, neverArrived } from './arrival.ts';
import { afterMute, autoEngine, expectedLive, firstThatOpens, mouthOrder, openedAs, tryOrder, type EngineCandidate } from './engine-choice.ts';
import { liveVoice } from './live-voices.ts';
import { cutsLeg, engineFor, type EngineLegs } from './voice-engines.ts';
import { candidatesNow, chatLine, logSend, nameSpeaker, standingConfig, voiceAgentOf, voiceConfig, voiceState } from './voice-setup.ts';
import { noteOnce, voiceFailed } from './voice-failures.ts';
import { quiet } from '../call-row.ts';
import { FRESH, NO_SINK, addTo, type Held, type OpenedSocket, type Session, type SocketCall, type VoiceCallsDeps } from './voice-held.ts';
import { hungUpBy, justTheTwo, voiceLeaves } from './voice-leaves.ts';
import { VoicePlaces } from './voice-places.ts';
import { MUTE_RENEWS, RENEW_MS, answered, renewable, swapIn, unwatch, watchMute } from './voice-renew.ts';

export type { OpenedSocket, SocketCall, VoiceCallsDeps } from './voice-held.ts';
export { MUTE_MS, MUTE_RENEWS, RENEW_MS } from './voice-renew.ts';
export class VoiceCalls {
  private readonly deps: VoiceCallsDeps;
  private readonly places = new VoicePlaces();
  private readonly watchers = new Map<string, Set<Partial<LiveVoiceEvents>>>();
  private readonly cutters = new Map<string, Set<(on: boolean) => void>>();
  private readonly renewers = new Map<string, Set<() => void>>();
  private readonly offs: Array<() => void>;
  private readonly limits: CallLimits;
  private readonly timers: Timers;
  /** How a voice goes once its call ended: its last words, its silent last turn, its close. */
  readonly parting: Parting;
  private readonly hangUps: HangUps;
  readonly refused = new RefusedModels(() => this.s.clock.now());

  constructor(deps: VoiceCallsDeps) {
    this.deps = deps;
    this.timers = deps.timers ?? realTimers;
    this.limits = new CallLimits(this.timers, () => this.s.clock.now());
    this.parting = new Parting({ voices: (callId) => this.places.voices(callId), end: (callId) => this.end(callId), endVoice: (held) => this.endVoice(held, undefined, false), control: (held, event) => this.control(held, event), now: () => this.s.clock.now(), timers: this.timers, log: (message, details) => quiet(() => this.s.log.info(message, details), undefined) });
    this.hangUps = new HangUps({ timers: this.timers, now: () => this.s.clock.now(), go: (held, said) => this.voice(held.callId, held.key) === held && (said || !deps.hub?.()?.state(held.callId)?.agents.some((agent) => agent.role === 'in')) && voiceLeaves({ services: deps.services, hub: deps.hub, endCall: (callId) => { this.parting.leaves(callId); this.endCall(callId); }, endVoice: (one, reason) => this.drop(one, reason) }, held) });
    this.offs = [deps.log.onEnd((_conversationId, callId, here) => { for (const held of this.places.onTheWay(callId)) this.endVoice(held, undefined, false); this.parting.over(callId, here); this.limits.forget(callId); })];
  }

  private get s(): RuntimeServices { return this.deps.services(); }

  /** One voice of a call: its shared voice, or an agent's own mouth. */
  private voice(callId: string, key?: string): Held | undefined { return this.places.voice(callId, key); }
  /** Every voice of a call. */
  private voices(callId: string): Held[] { return this.places.voices(callId); }

  /** Every engine for a call now, in Auto's order. */
  candidates(): EngineCandidate[] {
    return candidatesNow(this.s, [...this.places.voices(), ...this.places.onTheWay()].filter((held) => !held.leaving)); // one that leaves gives its place (parting.ts)
  }

  /** calls.engines: the offers and Auto's pick. */
  engines(): { engines: VoiceEngineOffer[]; auto?: VoiceEngineId; expected?: VoiceEngineId } {
    const candidates = this.candidates();
    const expected = expectedLive(candidates, (() => { try { return this.s.settings.get().voice?.engine; } catch { return undefined; } })());
    return { engines: candidates.map((candidate) => candidate.offer), ...(autoEngine(candidates) ? { auto: autoEngine(candidates) } : {}), ...(expected ? { expected } : {}) };
  }

  /** The running session of a call's shared voice, or of `agentId`'s own mouth. */
  sessionOf(callId: string, agentId?: string): LiveVoiceSession | undefined { return this.voice(callId, agentId ?? SHARED_VOICE)?.session; }
  /** The calls that hold a voice or have one connecting, also one that ended and whose voice still waits for its last words. */
  withVoice(): string[] { return this.places.calls(); }

  /**
   * A media leg's SDP offer for the running call `callId`, which `legKey` (a device key, or 'audio-port') holds: the engines
   * are tried in Auto's order; the first that opens answers. Throws when none can (the leg falls back to its own way).
   * Without `agentId` it is the call's shared voice and replaces every voice of the call (a new leg); with one, that agent's
   * own mouth, which replaces only an earlier mouth of the same agent. `renew`: the leg offers again for a mute voice (VOICE_RENEW).
   * `seat`: the leg is an agent's seat in an outside meeting, which hears of the call's limits (call-limits.ts).
   */
  async connect(callId: string, legKey: string, offer: string, options: { source?: AudioSource; agentId?: string; ear?: boolean; renew?: boolean; seat?: MeetingSeat } = {}): Promise<{ sdp: string; engine: VoiceEngineId }> {
    const running = this.deps.log.running().find((call) => call.callId === callId);
    if (!running) throw new WorkforceError('not_found', 'The call is not running.', { details: { callId } });
    if (this.deps.log.holder(callId) !== this.deps.log.who(legKey)) throw new WorkforceError('forbidden', 'Another device holds this call\'s audio.');
    if (options.renew) return this.renew(callId, legKey, offer);
    this.parting.makeRoom(callId);
    const mouth: VoiceMouth | undefined = options.agentId ? { agentId: options.agentId, ...(options.ear ? { ear: true } : {}) } : undefined;
    const key = mouth?.agentId ?? SHARED_VOICE;
    const earlier = this.voice(callId, key);
    if (mouth) { if (earlier) this.endVoice(earlier, undefined, false, true); } else this.end(callId); // a new leg (a reconnect, a take-over) replaces the old sessions
    const conversationId = running.conversationId;
    const agentId = mouth?.agentId ?? voiceAgentOf(this.s, conversationId, this.deps.log.record(conversationId, callId)?.ring?.by);
    const order = mouth ? mouthOrder(this.candidates(), this.voices(callId)) : tryOrder(this.candidates(), ['webrtc']);
    const main = mouth ? this.voice(callId) : undefined;
    const shared = main && liveVoice(main.config?.voice, main.engine === 'codex-live' ? 'codex' : 'public');
    const here = whileHere(this.s.db); // a removal while an engine opens is no failure of it: no other is tried and no line says so
    let held!: Held; // the try of now
    let said: { why?: string } | undefined; // what the line may say about the first engine that failed
    const over = () => here.aborted || held.closed === true || !this.running(callId); // hung up, or a newer leg took over: no engine failed, and nobody waits for a line (2.1.255)
    const { opened, failed, error } = await firstThatOpens(order, async (candidate) => {
      held = { callId, conversationId, key, ...(mouth ? { mouth } : {}), leg: legKey, source: options.source ?? 'person-mic', ...(options.seat ? { seat: options.seat } : {}), agentId, engine: candidate.offer.id, model: candidate.model, accountId: candidate.account?.id, ...FRESH() };
      const { answer } = await this.begin(held, candidate, voiceConfig(this.s, candidate, conversationId, agentId, held.source, shared), { offer }, { callId, conversationId, ...(mouth ? {} : { cut: (on: boolean) => this.cut(callId, on) }) }, { signal: here });
      return { sdp: answer ?? '', engine: candidate.offer.id };
    }, (candidate, caught) => {
      if (over()) { try { this.s.log.info('call voice no longer needed', { callId, engine: candidate.offer.id, why: caught.message }); } catch { /* no log */ } return true; }
      const why = voiceFailed(this.s, 'call voice engine failed', { callId, conversationId }, candidate.offer.id, caught);
      said ??= { why };
      return false;
    });
    if (opened) { if (failed) this.note(held, fallbackLine(failed, opened.engine, said?.why)); return opened; }
    // an agent's own mouth has no fallback here: the call goes on in its other voices
    if (mouth) throw error instanceof WorkforceError ? error : new WorkforceError('unavailable', 'No live voice engine can take this mouth now.');
    if (failed && !over()) this.note({ callId, conversationId, agentId } as Held, fallbackLine(failed, undefined, said?.why));
    throw error instanceof WorkforceError ? error : new WorkforceError('unavailable', 'No live voice engine can take this call now.');
  }

  /**
   * A device's realtime session (realtime/session.ts) opens its socket voice here: the engine of its provider account, the
   * session attached to the hub like every voice. The device keeps the audio queue and the call's chat lines (`listener`
   * hears the events first); an interrupt reaches the provider and, through `onInterrupt`, the device's playback.
   * As in connect(), the call's voice is its holder's: only the holder, or a way in that takes the call (`takes`), gets one;
   * a joined device is refused and the running voice stays. That one talks on until this one stands (voice-places.ts), then the
   * call comes here (`claim`): its owner ends a device's session (a take-over says TAKEN_OVER), a live voice gives way.
   */
  async openSocket(call: SocketCall, listener: Partial<LiveVoiceEvents>): Promise<OpenedSocket> {
    const { callId, conversationId } = call;
    if (!call.takes && this.deps.log.holder(callId) !== this.deps.log.who(call.leg)) {
      throw new WorkforceError('conflict', VOICE_ELSEWHERE, { details: { callId } });
    }
    const previous = this.voice(callId);
    if (previous && !previous.own && previous.leg === call.leg) this.clear(callId); // one device never has two voices
    const held: Held = { callId, conversationId, key: SHARED_VOICE, leg: call.leg, source: call.leg === AUDIO_PORT_LEG ? 'person' : 'person-mic', agentId: call.agentId, engine: call.candidate.offer.id, model: call.candidate.model, accountId: call.candidate.account?.id, ...FRESH(), own: true, listener };
    await this.begin(held, call.candidate, call.config, {}, { callId, conversationId, onAudio: (pcm) => { this.hangUps.sound(held, pcm.byteLength); call.onAudio(pcm); } }, call);
    const raw = held.raw!;
    return { session: raw, model: held.model, hub: held.viaHub === true, close: () => { if (this.voice(callId) === held) this.clear(callId); else { held.closed = true; try { raw.close(); } catch { /* closed */ } } }, lose: (reason) => this.drop(held, reason, true) };
  }

  /** Every agent left the call, `agentId` as the last (tool call.leave): its voice may still say the `note`, then it goes as if it had hung up itself (voice-leaves.ts). */
  agentsLeft(call: Pick<CallLiveState, 'callId' | 'conversationId' | 'people'>, agentId: string, note: boolean): void {
    const held = this.voice(call.callId);
    if (held?.session) { if (!held.leaving) this.hangUps.leaves(held, note); } else if (justTheTwo(this.s, call)) { hungUpBy(this.s, call, agentId); this.endCall(call.callId); }
  }

  /** Another listener of a call's voice events (the Audio Port's transcripts); returns its removal. */
  watch(callId: string, listener: Partial<LiveVoiceEvents>): () => void {
    return addTo(this.watchers, callId, listener);
  }

  /** A leg's playback cut (the Audio Port's leg drops the voice's audio while on); returns its removal. */
  onCut(callId: string, listener: (on: boolean) => void): () => void {
    return addTo(this.cutters, callId, listener);
  }

  /** A runtime leg's renewal (the Audio Port): the call's voice is mute – offer again with connect {renew}. Returns its removal. */
  onRenew(callId: string, listener: () => void): () => void { return addTo(this.renewers, callId, listener); }

  /** The shared voice cut its audio (an answer out of turn) or plays again: its leg mutes it (OUTPUT_CUT); never sent to the provider. A mouth is never cut – one that must stop is closed. */
  cut(callId: string, on: boolean): void {
    const held = this.voice(callId);
    if (!held || held.closed) return;
    quiet(() => this.s.log.info('call voice cut', { callId, on }), undefined);
    for (const listener of this.cutters.get(callId) ?? []) { try { listener(on); } catch { /* its own */ } }
    this.control(held, { type: OUTPUT_CUT, on });
  }

  /** calls.voiceEvents: events of a voice from the device that holds it – its connection there is gone (session.closed), its sound stands still or plays again (PLAYBACK), somebody speaks there (MIC_LOUD), or how the phone's sound stands (PHONE_SOUND: for the log alone); `agentId`: of that mouth only. */
  relayed(callId: string, legKey: string, events: unknown[], agentId?: string): void {
    const open = [...this.voices(callId), ...this.places.onTheWay(callId)].filter((one) => !one.closed && (!agentId || one.key === agentId));
    if (!open.length) throw new WorkforceError('not_found', 'No live voice runs in this call.', { details: { callId } });
    const held = open.find((one) => one.leg === legKey && one.key === SHARED_VOICE) ?? open.find((one) => one.leg === legKey);
    if (!held) throw new WorkforceError('forbidden', 'Another device holds this call\'s audio.');
    for (const event of events.slice(0, 200) as Array<Record<string, unknown> | null>) {
      if (!event || typeof event !== 'object') continue;
      if (event.type === PHONE_SOUND) {
        quiet(() => this.s.log.info('call phone sound', { callId, ...Object.fromEntries(PHONE_SOUND_KEYS.map((key) => [key, String(event[key] ?? '').slice(0, 60)])) }), undefined);
        continue;
      }
      if (event.type === PLAYBACK) quiet(() => this.s.log.warn('call voice playback', { callId, still: event.still === true, ms: Number(event.ms) || 0, by: String(event.by ?? '').slice(0, 20) }), undefined);
      if (event.type === MIC_LOUD) this.hangUps.loud(held); else if (event.type === ARRIVAL) this.arrived(held, event.ms); else held.session?.feed?.(event);
    }
  }

  /** The device's word on the last answer (arrival.ts): it had no sound there – the voice renews as a mute one does. */
  private arrived(held: Held, ms: unknown): void {
    if (!neverArrived(held, ms, this.s.clock.now())) return;
    quiet(() => this.s.log.warn('call voice without sound', { callId: held.callId, ms }), undefined);
    this.mute(held, held.gen, false);
  }

  /** The call ended (or its voice did, with `reason`): every session of it closes, also one that connects, the hub lets go of them and the listeners hear it. */
  end(callId: string, reason?: string): void {
    const told = this.clear(callId, reason);
    for (const [i, held] of this.places.onTheWay(callId).entries()) this.endVoice(held, reason, !told && i === 0);
  }

  /** The voices in a place end; one that still connects goes on. False: there were none, and no watcher heard of it. */
  private clear(callId: string, reason?: string): boolean {
    const voices = this.voices(callId);
    if (!voices.length) return false;
    // its mouths first, the shared voice last and in the order one voice ended before M-1; the watchers hear the end once
    const shared = this.voice(callId);
    for (const held of voices) if (held !== shared) this.endVoice(held, reason, false);
    if (shared) this.endVoice(shared, reason, true);
    else for (const watcher of this.watchers.get(callId) ?? []) { try { watcher.closed?.(reason ?? 'ended'); } catch { /* its own */ } }
    return true;
  }

  stop(): void {
    for (const callId of this.withVoice()) this.end(callId);
    for (const off of this.offs.splice(0)) off();
  }

  // ------------------------------------------------------------------ internals

  /** A word to a device's media leg (calls.voiceControl); the Audio Port's runtime leg hears its own listeners instead. */
  private control(held: Held, event: unknown): void {
    if (held.leg !== AUDIO_PORT_LEG) { try { this.s.bus.emit('calls.voiceControl', { callId: held.callId, event }); } catch { /* no bus */ } }
  }

  /** One voice ends: its session closes, the hub lets go of it; `watchers`: they hear it (the call's end tells them once). A mouth's device closes its peer – unless its new offer `replaced` it. */
  private endVoice(held: Held, reason: string | undefined, watchers: boolean, replaced = false): void {
    if (!this.places.has(held)) return;
    this.places.remove(held);
    held.closed = true;
    if (held.mouth && !replaced) this.control(held, { type: MOUTH, agentId: held.mouth.agentId, open: false } satisfies MouthControl);
    unwatch(held, this.timers);
    try { held.listener?.closed?.(reason); } catch { /* its own */ }
    if (watchers) for (const watcher of this.watchers.get(held.callId) ?? []) { try { watcher.closed?.(reason ?? 'ended'); } catch { /* its own */ } }
    for (const off of held.off.splice(0)) { try { off(); } catch { /* released */ } }
    try { held.sink?.closed(reason); } catch { /* the hub's own */ }
    try { held.session?.close(); } catch { /* closed */ }
    this.parting.gone(held);
  }

  /** One engine for one voice, from its first byte to its place in the hub: the engine opens, its session goes to the hub (so an
   *  interrupt can cut it before its first word) and the guards start. Throws what the engine throws; the call keeps no trace then. */
  private async begin(held: Held, candidate: EngineCandidate, base: LiveVoiceConfig, media: { offer?: string }, legs: EngineLegs, call: { signal?: StopSignal; onInterrupt?(): void; claim?(): void }): Promise<{ session: LiveVoiceSession; answer?: string }> {
    const config = standingConfig(this.s, this.deps.hub?.(), held, candidate, base);
    if (held.own) this.places.open(held); else this.places.put(held); // either way it counts for the login from now on
    held.candidate = candidate;
    held.config = config;
    held.legs = legs;
    const gen = ++held.gen;
    try {
      const opened = await this.engineOf(candidate, legs).open(config, this.events(held, candidate, gen), { ...media, source: held.source }, call.signal); // the leg says where its audio comes from
      if (held.closed || call.signal?.aborted) { opened.session.close(); throw new WorkforceError('conflict', 'The call ended while its voice opened.'); }
      held.raw = opened.session;
      candidate = held.candidate = openedAs(candidate, opened.model); held.model = candidate.model; // what the call shows and a renewal opens
      // the hub's session forwards to the engine's of now, and its tells arm the mute watchdog (voice-renew.ts)
      const forward = renewable(held, (text) => watchMute(held, text, this.timers, (at) => this.mute(held, at)), (what, chars, error) => logSend(this.s, held.callId, what, chars, error));
      const session = (call.onInterrupt ? cutsLeg(forward, () => call.onInterrupt?.()) : forward) as Session;
      held.session = personSource(held.source) ? session : guardOutside(session, config.instructions);
      if (held.own) this.places.stand(held, () => call.claim?.(), () => this.clear(held.callId));
      this.attach(held, candidate);
      for (const text of held.pending.splice(0)) held.session.tell(text); // what a lost voice never answered (drop)
      if (!held.own) this.guard(held, candidate);
      try { this.s.log.info('call voice engine opened', { callId: held.callId, engine: candidate.offer.id, model: candidate.model, leg: held.leg, source: held.source, chars: config.instructions.length, sections: held.sections }); } catch { /* the engine a call really speaks with; no log */ }
      return opened;
    } catch (error) {
      this.places.remove(held);
      try { held.raw?.close(); } catch { /* closed */ } // it opened, and the call or the hub refused it
      throw error;
    }
  }

  private engineOf(candidate: EngineCandidate, legs: EngineLegs): LiveVoiceEngine {
    return this.deps.engine?.(candidate) ?? engineFor(candidate, { services: this.deps.services, fetch: this.deps.fetch, connect: this.deps.connect, refused: this.refused, socketEngine: this.deps.socketEngine }, legs);
  }

  /** The watchdog fired: a mouth closes; for the shared voice its leg is asked to offer again (a runtime leg through onRenew, a device as calls.voiceControl). `silent`: the model never answered. */
  private mute(held: Held, gen: number, silent = true): void {
    if (held.proven || held.closed || held.leaving || held.gen !== gen || this.voice(held.callId, held.key) !== held) return;
    if (held.mouth) { this.drop(held, 'it stayed mute'); return; }
    const log = { callId: held.callId, engine: held.engine, model: held.model, renews: held.renews };
    if (held.renews >= MUTE_RENEWS) { try { this.s.log.warn('call voice stays mute', log); } catch { /* no log */ } this.giveUp(held); return; }
    held.renews++; held.muteTimer = this.timers.set(() => this.giveUp(held), RENEW_MS); // now it waits for the new offer
    if (silent) held.candidate = afterMute(held.candidate, this.refused);
    try { this.s.log.info('call voice mute: renewing its session', log); } catch { /* no log */ }
    if (held.leg === AUDIO_PORT_LEG) { for (const listener of this.renewers.get(held.callId) ?? []) { try { listener(); } catch { /* its own */ } } return; }
    this.control(held, { type: VOICE_RENEW });
  }

  /** No working shared voice to be had: the call's voice ends with one line (drop). A runtime leg keeps what it has. */
  private giveUp(held: Held): void {
    held.muteTimer = undefined;
    if (held.leg !== AUDIO_PORT_LEG) this.drop(held, 'it stayed mute');
  }

  /** The leg's new offer for a mute voice: the same engine opens again on it, takes the voice's standing rules, quiet mode, keyed
   *  facts and unanswered tells, and the old session closes. The hub keeps its session object; only its model may be another (mute). */
  private async renew(callId: string, legKey: string, offer: string): Promise<{ sdp: string; engine: VoiceEngineId }> {
    const held = this.voice(callId);
    if (!held || held.closed || held.leaving || !held.raw || !held.candidate || !held.config || !held.legs) throw new WorkforceError('not_found', 'No live voice runs in this call.', { details: { callId } });
    if (held.leg !== legKey) throw new WorkforceError('forbidden', 'Another device holds this call\'s audio.');
    const gen = held.gen + 1;
    const opened = await this.engineOf(held.candidate, held.legs).open(held.config, this.events(held, held.candidate, gen), { offer, source: held.source }, whileHere(this.s.db));
    if (held.closed || held.leaving || this.voice(callId, held.key) !== held) { try { opened.session.close(); } catch { /* closed */ } throw new WorkforceError('conflict', 'The call ended while its voice opened.'); }
    if (held.candidate.model !== held.model) { held.model = held.candidate.model; this.deps.hub?.()?.setVoiceModel(callId, held.model); }
    for (const text of swapIn(held, opened.session, gen, this.timers)) held.session?.tell(text); // through the session: the watchdog watches the new one too
    return { sdp: opened.answer ?? '', engine: held.engine };
  }

  /** The session's sink: the hub (attachVoice), the one writer of a WebRTC voice's lines; without one nothing is stored. */
  private attach(held: Held, candidate: EngineCandidate): LiveVoiceEvents {
    if (held.sink) return held.sink;
    const hub = held.session ? this.deps.hub?.() : undefined;
    let sink: LiveVoiceEvents | undefined;
    if (hub && held.session) {
      try { sink = hub.attachVoice(held.callId, held.session, voiceState(held, candidate), held.mouth); } catch (error) { // the hub has no entry for this call (no agent in its chat): the call runs without it
        if (!held.own) throw error;
        try { this.s.log.warn('call voice not attached to the hub', { callId: held.callId, error: String(error) }); } catch { /* no log */ }
      }
    }
    held.viaHub = sink !== undefined;
    held.sink = sink ?? NO_SINK;
    return held.sink;
  }

  /**
   * The session's events: the caller's listener and the watchers, then its sink. A late event of a replaced session – another
   * voice took its place, or an engine session a renewal replaced (`gen`) – goes nowhere.
   */
  private events(held: Held, candidate: EngineCandidate, gen: number): LiveVoiceEvents {
    const live = () => (this.places.has(held) && !held.closed && held.gen === gen ? held : undefined);
    const to = <K extends keyof LiveVoiceEvents>(name: K) => ((...args: unknown[]) => {
      if (!live()) return undefined;
      if (name === 'answerStarted' || name === 'said') answered(held, this.timers);
      if (name === 'answerStarted') answerBegins(held, this.s.clock.now());
      if (name === 'said') answerEnds(held, String(args[0]), (args[1] as { heardChars?: number } | undefined)?.heardChars === undefined, this.timers, () => this.control(held, { type: ARRIVAL }));
      if (name === 'heard' || name === 'heardPartial') { args = [args[0], held.source]; held.heardAt = this.s.clock.now(); } // the leg knows where its audio came from
      if (name === 'delegated' && held.lastTurn) held.lastTurn.handed++;
      this.hangUps.event(held, name, args[0]);
      if (name === 'heard' || (name === 'said' && held.seat)) held.heard?.(); // in a meeting what it says itself counts too
      // what someone else on the line asks is no hand-over of the person's: said as theirs, and never "now"
      if (name === 'delegated' && !personSource(held.source)) args = [outsideRequest(held.source, ownerName(this.s), String(args[0])), 'next'];
      for (const listener of [held.listener, ...(this.watchers.get(held.callId) ?? [])]) { try { (listener?.[name] as ((...a: unknown[]) => unknown) | undefined)?.(...args); } catch { /* a listener's own problem */ } }
      const sink = held.session ? this.attach(held, candidate) : NO_SINK; // an event before open() returned: nowhere
      return (sink[name] as ((...a: unknown[]) => unknown) | undefined)?.(...args);
    }) as LiveVoiceEvents[K];
    return {
      heardPartial: to('heardPartial'), heard: to('heard'), said: to('said'), speechStarted: to('speechStarted'), answerStarted: to('answerStarted'), answerDelta: to('answerDelta'), answerDone: to('answerDone'), micLevel: (peak) => { if (live()) this.hangUps.mic(held, peak); },
      // a tool of the hub's is the person's to use: none for someone else on the line
      delegated: to('delegated'), toolCall: async (name, args) => (live() && held.session && personSource(held.source) ? this.attach(held, candidate).toolCall(name, args) : 'Not available in this call.'), usage: to('usage'), error: to('error'),
      // config.speakers: the voice named who said a turn – the call's stored line gets it (live/speakers.ts); a new label is told
      // to the person's voice, whose rename_speaker then names a placeholder it gave
      speaker: (label, heard, was) => { if (live()) nameSpeaker(this.s, held, label, heard, was); },
      closed: (reason) => { if (held.gen === gen) this.drop(held, reason); },
    };
  }

  /**
   * The voice ends while nobody hung up: it closes. An agent's own mouth ends alone – the call and its other voices go on.
   * The shared voice's end (a lost control line, its session's length, paid use off) ends the live voice: the device's media leg closes
   * with the line and the call goes on in the chat. A caller
   * that writes its own lines (`own`) tells its device itself: it always hears a reason, for the call goes on. `act`: the person
   * can act on `reason`, so the line says it; any other reason stays in the log and the record. A replaced or closed session: nothing.
   */
  private drop(held: Held, reason: string | undefined, act = false): void {
    if (!this.places.has(held) || held.closed) return;
    if (held.leaving) { this.endVoice(held, reason, true); return; } // the call is over: no news to anyone
    if (held.key !== SHARED_VOICE) {
      this.endVoice(held, reason, false);
      try { this.s.log.info('call mouth ended', { callId: held.callId, agentId: held.key, reason }); } catch { /* no log */ }
      return;
    }
    const left = reason === VOICE_LEFT;
    if (reason && !left) voiceFailed(this.s, 'call voice ended', held, held.engine, act ? new WorkforceError('unavailable', reason, { details: PERSON_CAN_ACT }) : reason);
    const line = left ? VOICE_LEFT : fallbackLine('ended', undefined, act ? reason : undefined);
    this.endVoice(held, held.own ? line : reason, (this.voice(held.callId, held.key) ?? held) === held); // one that only connected beside a running voice is no news to the watchers
    if (held.own) return;
    // the shared voice is gone: its mouths end with it and the device closes its leg with the line (F3)
    for (const one of this.voices(held.callId)) if (one.mouth) this.endVoice(one, 'the call voice ended', false);
    if (reason && !left) this.note(held, line);
    this.control(held, { type: VOICE_ENDED, reason: line });
  }

  private running(callId: string): boolean { return this.deps.log.running().some((call) => call.callId === callId); }

  private endCall(callId: string): void { try { this.deps.log.end(callId); } catch (error) { this.s.log.warn('call did not end', { callId, error: String(error) }); } }

  /** The call itself ends (call-limits.ts): a line in the chat says why. */
  private hangUp(held: Held, why: string): void {
    if (this.voice(held.callId, held.key) !== held || held.leaving) return;
    this.note(held, why);
    this.endCall(held.callId);
    if (!held.lastTurn) this.end(held.callId);
  }

  /** The forgotten call's end, chat lines during the call (until P2's Bridge does it), and the cost lock for a paid engine. */
  private guard(held: Held, candidate: EngineCandidate): void {
    const s = this.s;
    // the call's limits and its chat lines belong to its shared voice; a mouth has only its cost lock
    if (held.key === SHARED_VOICE) {
      const limits = this.limits.watch(held.callId, {
        paid: candidate.offer.paid === 'api', seat: held.seat,
        say: (line) => { try { if (!held.leaving) held.raw?.tell(line); } catch { /* the session went */ } }, // past the mute watchdog: unanswered, the call just ends
        end: (why) => this.hangUp(held, why),
      });
      held.heard = () => limits.heard();
      held.off.push(() => limits.stop());
      if (!this.deps.hub?.()) {
        const line = (message: Message) => chatLine(this.s, held, message, held.session);
        held.off.push(s.bus.on('message.created', line), s.bus.on('message.updated', line));
      }
    }
    if (candidate.offer.paid === 'api' && candidate.account) {
      const account = candidate.account;
      held.off.push(s.bus.on('settings.updated', () => {
        if (!withinPlan(s.settings, [s.accounts.get(account.id) ?? account], s.clock.now()).length) this.drop(held, 'Paid use was switched off', true);
      }));
    }
  }

  /** The one writer of a call's voice line (a fallback; calls.voiceMiss – 3.1.100): from the voice's agent, else the chat's. */
  note(held: Pick<Held, 'callId' | 'conversationId'> & { agentId?: string }, text: string): void {
    noteOnce(this.s, held, text, held.agentId ?? quiet(() => voiceAgentOf(this.s, held.conversationId), undefined)); // a group: the chat's line
  }
}
