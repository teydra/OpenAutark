// Realtime voice on this device (the chat header's call cell, CallHeader.tsx): the microphone at 24 kHz PCM16 goes to the
// runtime in ~100 ms pieces (calls.realtimeSend – the provider connection and its key stay in the runtime); the answer audio
// comes back through a long poll (calls.realtimePull) and plays gap-free in order. When the person talks over it
// ('interrupted'), playback stops at once and the runtime is told how much was heard. The audio output is made inside the tap
// (prepareRealtimeOutput): mobile browsers keep a context made later suspended. A callId takes that call; when another device
// takes it over, the session ends with TAKEN_OVER (no fallback). Mute sends silence of the same length (mute.ts); the levels
// go to the card's meters (levels.ts); realtimePhase says connecting / listening / speaking. A new session starts unmuted.
// startLive: when the chat's engine runs on WebRTC, the call opens (calls.start) and this device's media leg (media-leg.ts)
// carries it; when the leg cannot connect, LiveFailed carries the call it opened, so the fallback takes that call. A PC
// that cannot be reached any more ends it here (lost-pc.ts), with CALL_LOST.
// Owns: capture, playback and the two loops of one session; which kind of session runs. Never: provider protocol, keys,
// or the chat.

import { batch, effect, signal } from '@preact/signals';
import { REALTIME_RATE, TAKEN_OVER, type RealtimeOut } from '../../../shared/model/call.ts';
import type { VoiceEngineId, VoiceEngineOffer } from '../../../shared/model/call-live.ts';
import { fallbackLine } from '../../../shared/model/voice-line.ts';
import { CALL_LOST, ON_OTHER_DEVICE } from '../../../shared/voice/conversation-parts.ts';
import { openMicrophone, type Microphone, type SampleListener } from '../../lib/microphone.ts';
import { meterLevel, Pcm16Encoder, rms } from '../../lib/pcm.ts';
import { pcm16Samples } from '../../../shared/voice/wav.ts';
import { rpc } from '../../lib/rpc.ts';
import { checkChatTarget, waitForChatTarget } from '../../lib/chat-target.ts';
import { session } from '../../lib/session.ts';
import { connectionFailure } from '../../lib/rpc-error.ts';
import { voiceSessions } from '../../lib/shell-state.ts';
import { onNative, sendNative } from '../../pwa/native-port.ts';
import { liveCalls } from './call-notices.ts';
import { tellOrigin } from './call-origin.ts';
import { CallMicrophone } from './call-microphone.ts';
import { micMeter, playMeter } from './levels.ts';
import { heldElsewhere, leaveCall, realtimeCloser, startThroughBreak, throughBreak, watchLostPc, whyGone } from './lost-pc.ts';
import { staying } from './stay.ts';
import { analyserMeter, canStartMedia, startMedia, stopMedia, type MediaLegDeps } from './media-leg.ts';
import type { LegAudio, LegPeer } from './leg-peer.ts';
import { VoiceSight } from './voice-sight.ts';
import { callMuted, heardSamples, setCallMuted } from './mute.ts';
import { phoneSound } from './phone-sound.ts';
import { cancelStart, connectingIn, conversationOpens, keepConnecting, goesOnIn, sameTurn, startingChat, startsNow } from './start-turn.ts';
import { silentTrack } from './quiet-line.ts';
import { browserTurnFeed, feedTurns } from './turn-feed.ts';
import { openVoiceOut, soundLog, type VoiceOut } from './voice-out.ts';
import type { CallTarget } from './call-target.ts';
import { discardRealtimeOutput } from './realtime-output.ts';
export { browserDeps, prepareRealtimeOutput, discardRealtimeOutput } from './realtime-output.ts';
import { callOutput } from './call-volume.ts';

const CHUNK_BYTES = 4800; // 100 ms of 24 kHz PCM16

/** The chat whose realtime session runs on this device (null: none). */
export const realtimeChat = signal<string | null>(null);
/** B-085: where this device's realtime session stands (the call card's status). */
export const realtimePhase = signal<'connecting' | 'listening' | 'speaking'>('connecting');

/** This device's realtime voice for the chat is still on its way: nobody hears the person yet. */
export function legConnecting(conversationId: string): boolean {
  if (realtimeChat.value === conversationId) return realtimePhase.value === 'connecting';
  return connectingIn.value === conversationId && !voiceSessions.value.some((chat) => chat.conversationId === conversationId);
}

/** Voice or realtime voice runs in this chat on this device, or the one goes on with the call after the other ended (7.1.30). */
export function talking(conversationId: string): boolean {
  return realtimeChat.value === conversationId || goesOnIn.value === conversationId || connectingIn.value === conversationId || voiceSessions.value.some((chat) => chat.conversationId === conversationId);
}

export interface RealtimeDeps {
  call: typeof rpc.call;
  openMicrophone(onSamples: SampleListener): Promise<Microphone>;
  newOutput(): AudioContext;
}

const base64 = (bytes: Uint8Array) => { let text = ''; for (const byte of bytes) text += String.fromCharCode(byte); return btoa(text); };
const unbase64 = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

export class RealtimeCall {
  readonly conversationId: string;
  private readonly deps: RealtimeDeps;
  private sessionId: string | null = null;
  private mic: CallMicrophone | null = null;
  private encoder: Pcm16Encoder | null = null;
  private rate = 0; // of the microphone in use: one opened again may have its own
  private pending: number[] = [];
  private output: AudioContext | null = null;
  /** The answer on its way to the other people in the call. */
  private relay: VoiceOut | null = null;
  private playing = new Set<AudioBufferSourceNode>();
  private playAt = 0;
  private answerStarted = 0; // output clock when the current answer began
  private closed = false;
  private closeSession?: (id: string) => void;
  private readonly prepared: AudioContext | null;
  private readonly callId?: string;
  /** 21.1.69: the ring is answered only on the PC that rang (calls.realtimeOpen `there`). */
  private readonly there: boolean;

  /** `output`: the audio output made in the tap (else one is made when the session opened); `callId`: the call it takes. */
  constructor(conversationId: string, deps: RealtimeDeps, output?: AudioContext | null, callId?: string, there = false) {
    this.conversationId = conversationId;
    this.deps = deps;
    this.prepared = output ?? null;
    this.callId = callId;
    this.there = there;
  }

  async start(onEnd: (reason?: string) => void): Promise<void> {
    const opened = await this.deps.call('calls.realtimeOpen', { conversationId: this.conversationId, ...(this.callId ? { callId: this.callId } : {}), ...(this.callId && this.there ? { there: true } : {}) });
    if (this.closed) { this.closeSession!(opened.sessionId); return; }
    this.sessionId = opened.sessionId;
    this.output = this.prepared ?? this.deps.newOutput();
    this.relay = openVoiceOut(this.conversationId, this.output, soundLog(this.deps.call, this.conversationId, this.callId));
    this.mic = new CallMicrophone((samples, rate) => this.capture(samples, rate), (onSamples) => this.deps.openMicrophone(onSamples), { listed: true });
    await this.mic.open();
    if (this.closed) return; // hung up while it opened
    realtimePhase.value = 'listening';
    void this.pullLoop(onEnd);
  }

  /** `leaving` false: the voice ended by itself. Its session is over on the PC, and the call may go on here in another voice, so nothing says goodbye: that would end the call's recording and hang it up. */
  stop(leaving = true): void {
    if (this.closed) return;
    this.closed = true;
    const id = this.callId ?? liveCalls.peek().find((one) => one.conversationId === this.conversationId && one.state === 'running')?.callId;
    if (leaving) this.closeSession = realtimeCloser(this.deps.call, id);
    this.mic?.close();
    this.mic = null;
    this.cut();
    this.relay?.close();
    const output = this.output ?? this.prepared;
    void output?.close().catch(() => undefined);
    this.output = null;
    if (this.sessionId) this.closeSession?.(this.sessionId);
  }

  private capture(samples: Float32Array, rate: number): void {
    if (this.closed || !this.sessionId) return;
    if (!this.encoder || rate !== this.rate) { this.encoder = new Pcm16Encoder(rate, REALTIME_RATE); this.rate = rate; }
    const heard = heardSamples(samples); // muted: silence of the same length, the stream goes on
    micMeter.push(heard === samples ? meterLevel(rms(samples)) : 0, performance.now());
    for (const byte of this.encoder.push(heard)) this.pending.push(byte);
    while (this.pending.length >= CHUNK_BYTES) {
      const chunk = Uint8Array.from(this.pending.splice(0, CHUNK_BYTES));
      void this.deps.call('calls.realtimeSend', { sessionId: this.sessionId, audio: base64(chunk) }).catch(() => undefined);
    }
  }

  private async pullLoop(onEnd: (reason?: string) => void): Promise<void> {
    let after = 0;
    while (!this.closed && this.sessionId) {
      let pull;
      try { pull = await this.deps.call('calls.realtimePull', { sessionId: this.sessionId, after }); } catch { // a lost connection rejects it
        if (!this.closed) { this.stop(false); onEnd(fallbackLine('ended')); }
        return;
      }
      for (const event of pull.events) this.handle(event);
      after = pull.next;
      if (pull.closed) { if (!this.closed) { this.stop(false); onEnd(pull.closed); } return; }
    }
  }

  private handle(event: RealtimeOut): void {
    if (event.type === 'audio') this.play(unbase64(event.data));
    else if (event.type === 'speaking') { this.answerStarted = Math.max(this.output?.currentTime ?? 0, this.playAt); realtimePhase.value = 'speaking'; }
    else if (event.type === 'done') realtimePhase.value = 'listening'; // its audio may still play (the card reads playMeter)
    else if (event.type === 'interrupted') { this.interrupted(); realtimePhase.value = 'listening'; }
    // 'error' (a provider's own words) is never shown: the voice's end says its own line (voice-line.ts)
  }

  private play(pcm: Uint8Array): void {
    const output = this.output;
    if (!output || !pcm.byteLength) return;
    const samples = pcm16Samples(pcm);
    const buffer = output.createBuffer(1, samples.length, REALTIME_RATE);
    buffer.getChannelData(0).set(samples);
    const source = output.createBufferSource();
    source.buffer = buffer;
    source.connect(callOutput(output)); // at the call's level (call-volume.ts, 8-1.18)
    this.relay?.into(source);
    this.playAt = Math.max(this.playAt, output.currentTime);
    playMeter.queue(meterLevel(rms(samples)), performance.now() + (this.playAt - output.currentTime) * 1000, buffer.duration * 1000);
    source.start(this.playAt);
    this.playAt += buffer.duration;
    this.playing.add(source);
    source.onended = () => this.playing.delete(source);
  }

  /** The person talked over the answer: playback stops now and the runtime learns how much was heard. */
  private interrupted(): void {
    const output = this.output;
    if (!output || !this.playing.size) return;
    const heardMs = Math.max(0, (output.currentTime - this.answerStarted) * 1000);
    this.cut();
    if (this.sessionId) void this.deps.call('calls.realtimeInterrupt', { sessionId: this.sessionId, playedMs: Math.round(heardMs) }).catch(() => undefined);
  }

  private cut(): void {
    for (const source of this.playing) { try { source.stop(); } catch { /* already stopped */ } }
    this.playing.clear();
    this.playAt = this.output?.currentTime ?? 0;
    playMeter.clear();
  }
}

interface Session { stop(): void }
let current: Session | null = null;
let bound: CallTarget | undefined;
/** Only the running voice's original target; never look up its number again for a pin. */
export function realtimeTarget(): CallTarget | undefined { return current ? bound : undefined; }

/** This device's voice is now `session`, still connecting. */
function enter(session: Session, conversationId: string, target?: CallTarget): void {
  bound = target;
  current = session;
  realtimePhase.value = 'connecting'; // before the chat: the last call's phase never counts for this one
  realtimeChat.value = conversationId;
}

/** `session` is over; a newer one is left alone. */
function leave(session: Session): void { if (current === session) clear(); }

/** Runs once a voice stopped by itself; true: its call goes on here in another voice. */
export type VoiceEnd = (reason?: string) => boolean | void;

/** `session` stopped by itself, or did not connect. When its call goes on here, nobody sees a moment without it, and a person who is muted stays muted (7.1.30). */
function stopped(session: Session, onEnd: VoiceEnd, reason?: string): void {
  const muted = callMuted.peek();
  batch(() => { leave(session); if (onEnd(reason) === true) setCallMuted(muted); });
}

/** A voice here is over, and Mute with it – unless a conversation in another chat talks on or still opens its microphone: Mute is that one's too (7.1.30). */
const endMute = (): void => { if (!voiceSessions.peek().length && !conversationOpens()) setCallMuted(false); };
/** Mute ends with the last voice here, when no start is on its way either: left on, it would keep this device's own microphone out of a recording (7.1.30). */
export function unmuteUnheld(): void { if (realtimeChat.peek() === null && startingChat.peek() === null) endMute(); }

/** A new call takes the place of a live voice: Mute was that call's. */
function replace(session: Session): void { session.stop(); endMute(); }

/** Starts realtime voice in `conversationId` on this device (from a tap); `onEnd` runs once it stops by itself; `callId`: the call it takes. */
export async function startRealtime(conversationId: string, onEnd: VoiceEnd, deps: RealtimeDeps, output?: AudioContext | null, callId?: string, there = false, target?: CallTarget): Promise<void> {
  if (current) replace(current);
  const call = new RealtimeCall(conversationId, deps, output, callId, there), still = sameTurn();
  enter(call, conversationId, target);
  try {
    await call.start((reason) => stopped(call, onEnd, reason));
  } catch (error) {
    call.stop();
    stopped(call, () => { keepConnecting(conversationId, still); return true; }); // the voice conversation may take over: no Join meanwhile (7.1.38)
    throw error;
  }
}

/** The engines whose voice a device carries over WebRTC (shared/model/call-live.ts TRANSPORT 'webrtc'). */
const WEBRTC: readonly VoiceEngineId[] = ['codex-live', 'gpt-live'];

/** A WebRTC start that did not connect; `callId`: the call it opened (the fallback takes it). `beside`: no voice was tried – another device holds the call, this one is in it beside that one; `own` (7.1.14): that is the person's own other device, and no voice is tried after it either. */
export class LiveFailed extends Error {
  readonly callId: string;
  readonly beside: boolean;
  readonly own: boolean;
  constructor(message: string, callId: string, beside = false, own = false) {
    super(message);
    this.name = 'LiveFailed';
    this.callId = callId;
    this.beside = beside;
    this.own = own;
  }
}

/** A live voice the call should have run on, and why it did not (calls.voiceMiss). */
export interface LiveMiss { engine: VoiceEngineId; why: string }

/** 3.1.100: the line why this chat's call runs without its live voice (from calls.voiceMiss) – the call screen shows it. */
export const liveMiss = signal<{ conversationId: string; line: string } | null>(null);

/**
 * Whether a call in this chat runs on a WebRTC engine now and this page carries it ({engine}); or the live voice the
 * person expects cannot run here ({miss}: which and why – 3.1.100, never silence); null: none is expected.
 * Which one is expected the runtime says (calls.engines `expected`, engine-choice.ts expectedLive). Throws when the link went
 * away under the question and stayed away: that says nothing about the voice.
 */
export async function liveEngine(conversationId: string, call: typeof rpc.call = rpc.call): Promise<{ engine: VoiceEngineId } | { miss: LiveMiss } | null> {
  let offers: { engines: VoiceEngineOffer[]; auto?: VoiceEngineId; expected?: VoiceEngineId };
  const still = sameTurn();
  try { offers = await startThroughBreak(() => call('calls.engines', { conversationId }), () => !still()); } catch (error) {
    if (connectionFailure(error)) throw error;
    return null; // a runtime without live voice
  }
  const expected = 'expected' in offers ? offers.expected : offers.auto && WEBRTC.includes(offers.auto) ? offers.auto : undefined; // an older PC: Auto's live pick
  const wanted = expected && offers.engines.find((offer) => offer.id === expected);
  if (!wanted) return null;
  if (!wanted.available) return { miss: { engine: wanted.id, why: wanted.why ?? 'not available now' } };
  if (!canStartMedia()) return { miss: { engine: wanted.id, why: 'this app has no WebRTC or no microphone access here' } };
  return { engine: wanted.id };
}

/** Says why the live voice did not start (the call and the log get the line, the call screen shows it). */
export function reportMiss(conversationId: string, miss: LiveMiss, callId?: string, call: typeof rpc.call = rpc.call): void {
  void call('calls.voiceMiss', { conversationId, engine: miss.engine, why: miss.why.replace(/\s+/g, ' ').slice(0, 300), ...(callId ? { callId } : {}) })
    .then(({ line }) => { liveMiss.value = { conversationId, line }; })
    .catch(() => { liveMiss.value = { conversationId, line: fallbackLine(miss.engine) }; }); // an older PC: the plain line
}

/** A start nobody waits for any more had the PC open or take `callId`: this device leaves it, unless it talks there or is about to. `dropped`: nobody hung up (lost-pc.ts leaveCall). */
export function leaveUnheld(call: typeof rpc.call, conversationId: string, callId: string, dropped = false): void {
  const talks = (current && realtimeChat.peek() === conversationId) || voiceSessions.peek().some((chat) => chat.conversationId === conversationId);
  if (!talks && !startsNow(conversationId)) void leaveCall(call, callId, dropped).catch(() => undefined);
}

/** How long the chat's running call may take to be known on another PC of the company, the page having moved there with the link. */
export const LATE_ROW_MS = 3000;

/**
 * 7.1.13: the link went away under a start that is given up now, so the PC may have opened or taken a call for it. This device
 * leaves it once the link is back, when it still runs: `callId`, else the chat's calls (one it is not in stays as it is: the PC
 * refuses the leave). As one whose connection closed: another person in it talks on – unless the person `hungUp`, then a call of
 * two is over for both. 7.1.19: the link may come back to another PC, which hears of the call a moment later: it is asked twice.
 */
export async function leaveLost(call: typeof rpc.call, conversationId: string, callId?: string, hungUp = false, chatRef?: string): Promise<void> {
  const mine = (one: { callId: string; conversationId: string; state: string }) => one.state === 'running' && (callId ? one.callId === callId : one.conversationId === conversationId);
  const running = () => throughBreak(async () => {
    if (callId || chatRef === undefined) return call('calls.live');
    const target = { conversationId, chatRef };
    await waitForChatTarget(target);
    const link = session.peek();
    checkChatTarget(target);
    const [row, list] = await Promise.all([call('chats.get', { id: conversationId }), call('calls.live')]);
    checkChatTarget(target);
    if (link !== session.peek() || row.id !== conversationId || row.chatRef !== chatRef) throw new Error('Chat changed.');
    return list;
  }, () => false).then(({ calls }) => calls.filter(mine).map((one) => one.callId));
  const later = () => new Promise((resolve) => setTimeout(resolve, LATE_ROW_MS)).then(running);
  const left = await running().then((calls) => (calls.length ? calls : later())).catch(() => (callId ? [callId] : []));
  for (const id of left) leaveUnheld(call, conversationId, id, !hungUp);
}

/** Live starts whose call the PC still opens. */
let opening = 0;

/** The browser's parts of a media leg; `output`: the audio context made in the tap (its analysers drive the meters). */
export function browserMediaDeps(output: AudioContext | null): MediaLegDeps {
  return {
    call: staying(rpc.call),
    on: rpc.on,
    peer: () => new RTCPeerConnection({ bundlePolicy: 'max-bundle' }) as unknown as LegPeer,
    // the app's one door to the microphone (lib/microphone.ts arms the desktop gate first); the leg stops the stream's tracks
    mic: async (constraints) => (await openMicrophone(undefined, { constraints, call: true })).stream,
    audio: () => new Audio() as unknown as LegAudio,
    meter: (stream) => analyserMeter(output, stream),
    sight: (id) => new VoiceSight(id, rpc.call),
    phone: phoneSound,
    silent: silentTrack,
    turns: (callId) => feedTurns(callId, browserTurnFeed(rpc.call)),
    calls: () => liveCalls.peek(),
    watchCalls: (fn) => effect(() => { void liveCalls.value; fn(); }),
    now: () => performance.now(),
    every: (ms, fn) => { const timer = setInterval(fn, ms); return () => clearInterval(timer); },
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}

/**
 * Starts the chat's call on a WebRTC voice engine (from a tap): opens or takes the call, then this device's media leg.
 * `onEnd` runs once the leg stops by itself (no reason: the call ended; TAKEN_OVER: another device took it; CALL_LOST: its PC is gone). Throws
 * LiveFailed (with the call it opened) when the voice cannot connect. Hung up or overtaken by a newer start while the PC opened
 * the call (start-turn.ts): it opens nothing here and returns quietly. A short break of the link under calls.start: it is asked
 * again (a ring answered `there` is asked again by call-start.ts atTheRingingPc).
 */
export async function startLive(conversationId: string, onEnd: VoiceEnd, output: AudioContext | null | undefined, callId: string | undefined, deps: MediaLegDeps, there = false, target?: CallTarget): Promise<void> {
  const before = current;
  const still = sameTurn();
  if (before) replace(before); // from here on Mute is the person's, also before this one answered
  current = null;
  const ask = () => deps.call('calls.start', { conversationId, ...(callId ? { callId } : {}), ...(callId && there ? { there: true } : {}) });
  const open = () => (callId && there ? ask() : startThroughBreak(ask, () => !still()));
  let started: Awaited<ReturnType<typeof open>>;
  const failed = (message: string) => new LiveFailed(message, started.callId);
  // the call before is over, and shown until the last start answered: a phone's app pauses a page without a voice.
  const clearBefore = () => { if (!current && !opening) realtimeChat.value = null; };
  try {
    opening++;
    const removed = new Set<string>(); // the PC is known only once calls.start answers
    const off = onNative('pc.removed', ({ deviceId }) => { if (typeof deviceId === 'string' && deviceId) removed.add(deviceId); });
    try { started = await open(); } finally { opening--; off(); }
    if (!still()) { clearBefore(); discardRealtimeOutput(output); leaveUnheld(deps.call, conversationId, started.callId, !still.hungUp()); return; }
    if (started.joined) throw new LiveFailed(started.own ? ON_OTHER_DEVICE : 'This device is in the call beside another one.', started.callId, true, started.own);
    if (removed.size && removed.has(started.holder.split('/')[0]!)) { clearBefore(); discardRealtimeOutput(output); onEnd(CALL_LOST); return; }
    if (started.voice && started.voice.transport !== 'webrtc') throw failed('The call runs on another voice.');
  } catch (error) {
    clearBefore();
    throw error;
  }
  let ended = false;
  let relay: VoiceOut | null = null;
  const over = (dropped: boolean) => { if (ended) return; ended = true; offLost(); stopMedia(); relay?.close(); discardRealtimeOutput(output); void leaveCall(deps.call, started.callId, dropped).catch(() => undefined); };
  const session = { stop: () => over(false) };
  const offLost = watchLostPc(() => { over(true); leave(session); onEnd(CALL_LOST); }); // nobody hung up: another person in the call talks on (7.1.19)
  enter(session, conversationId, target);
  const close = () => { offLost(); relay?.close(); };
  relay = openVoiceOut(conversationId, output ?? null, soundLog(deps.call, conversationId, started.callId));
  const mix = relay;
  try {
    await startMedia(started.callId, started.holder, mix ? { ...deps, relay: (stream) => mix.tap(stream) } : deps, {
      phase: (phase) => { if (current === session) realtimePhase.value = phase; },
      ended: (reason) => {
        ended = true;
        close();
        discardRealtimeOutput(output);
        if (reason) { stopped(session, onEnd, reason); return; }
        leave(session);
        void whyGone(deps.call, started.callId).then(onEnd);
      },
    });
    tellOrigin(deps.call, conversationId, callId, started.callId);
  } catch (error) {
    const elsewhere = !ended && await heldElsewhere(deps.call, started.callId, started.holder); // shown as connecting until the PC said so
    close();
    stopped(session, () => { if (!ended && !elsewhere) keepConnecting(conversationId, still); return !elsewhere; });
    if (ended) return; // hung up while it connected, or its end is told already: no other voice opens the microphone again
    ended = true;
    if (elsewhere) { discardRealtimeOutput(output); onEnd(TAKEN_OVER); return; } // no other voice may take it back
    throw failed((error as Error)?.message || 'The live voice did not connect.');
  }
}

/** No live or realtime voice is shown here any more. */
function clear(): void {
  current = null;
  realtimeChat.value = null;
  endMute();
}

/** The person hangs up: this device's live or realtime voice ends, and a start still on its way no longer counts. With `conversationId` only that chat's. */
export function stopRealtime(conversationId?: string): void {
  // Tell Android before voice.live goes off. Without this, the bubble retries a quiet start on an intentional End.
  // The notification stops every voice: another start may already have replaced the bubble's in startingChat.
  const ending = new Set([startingChat.peek(), realtimeChat.peek(), ...voiceSessions.peek().map((chat) => chat.conversationId)]);
  for (const chat of ending) {
    if (chat && (conversationId === undefined || conversationId === chat)) sendNative({ t: 'call.hungUp', chat });
  }
  cancelStart(conversationId); // the chat shown may be the last call's, while another chat's start is on its way
  if (conversationId !== undefined && realtimeChat.peek() !== conversationId) return;
  const call = current;
  clear();
  call?.stop();
}
