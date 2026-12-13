// Realtime voice on this device (the chat header's call cell with settings.voice.realtime 'auto', CallHeader.tsx):
// the microphone at 24 kHz PCM16 goes to the runtime in ~100 ms pieces (calls.realtimeSend – the provider
// connection and its key stay in the runtime), the answer audio comes back through a long poll
// (calls.realtimePull: each call waits for the runtime's next events, nothing ticks) and is played gap-free
// in order; when the person talks over it ('interrupted') playback stops at once and the runtime is told
// how much was heard. When it ends by itself the chat's voice conversation takes over (CallHeader.tsx). The
// audio output is made inside the tap (prepareRealtimeOutput) – mobile browsers keep a context made later
// suspended, so no answer would be heard. B-081: a callId takes that call (an agent's ring, or a call on another device);
// when another device takes it over, the session ends with TAKEN_OVER (CallHeader.tsx then starts no fallback).
// B-085 (call card, CallCard.tsx): Mute sends silence of the same length (mute.ts); each captured block's level and
// each answer piece's level at its play time go to the card's meters (levels.ts); realtimePhase says connecting /
// listening / speaking (the provider's 'speaking' and 'done'). A new session starts unmuted.
// Calls rebuilt P4b (DESIGN 07.12.2026 §5.2): startLive – when Auto's engine for the chat runs on WebRTC (ChatGPT Live on
// the person's plan, GPT-Live on an API key) the call opens (calls.start) and this device's media leg (media-leg.ts)
// carries it: realtimeChat, realtimePhase, Mute and the meters work as above, the End button ends the call (calls.end).
// When the leg cannot connect, LiveFailed carries the call it opened, so the caller's fallback (the voice conversation)
// takes that call instead of opening a second one; the runtime has started the free voice for it already.
// Owns: capture, playback and the two loops of one session; which kind of session runs. Never: provider protocol, keys,
// or the chat.

import { batch, effect, signal } from '@preact/signals';
import type { ResultOf } from '../../../shared/api/methods.ts';
import type { RealtimeOut } from '../../../shared/model/call.ts';
import { REALTIME_RATE } from '../../../shared/model/call.ts';
import type { VoiceEngineId, VoiceEngineOffer } from '../../../shared/model/call-live.ts';
import { fallbackLine } from '../../../shared/model/voice-line.ts';
import { openMicrophone } from '../../lib/microphone.ts';
import type { Microphone, SampleListener } from '../../lib/microphone.ts';
import { meterLevel, Pcm16Encoder, rms } from '../../lib/pcm.ts';
import { pcm16Samples } from '../../../shared/voice/wav.ts';
import { bridge } from '../../lib/platform.ts';
import { rpc } from '../../lib/rpc.ts';
import { voiceSessions } from '../../lib/shell-state.ts';
import { liveCalls } from './call-notices.ts';
import { micMeter, playMeter } from './levels.ts';
import { analyserMeter, canStartMedia, startMedia, stopMedia, type LegAudio, type LegPeer, type MediaLegDeps } from './media-leg.ts';
import { heardSamples, setCallMuted } from './mute.ts';
import { openVoiceOut, type VoiceOut } from './voice-out.ts';

const CHUNK_BYTES = 4800; // 100 ms of 24 kHz PCM16

/** The chat whose realtime session runs on this device (null: none). */
export const realtimeChat = signal<string | null>(null);
export const realtimeCallId = signal<string | null>(null);

function setRealtime(chat: string | null, callId?: string): void {
  batch(() => {
    realtimeChat.value = chat;
    realtimeCallId.value = callId ?? null;
  });
}

/** B-085: where this device's realtime session stands (the call card's status). */
export const realtimePhase = signal<'connecting' | 'listening' | 'speaking'>('connecting');

/** This device's realtime voice for the chat is still on its way: nobody hears the person yet. */
export function legConnecting(conversationId: string): boolean {
  return realtimeChat.value === conversationId && realtimePhase.value === 'connecting';
}

/** Voice or realtime voice runs in this chat on this device. */
export function talking(conversationId: string): boolean {
  return realtimeChat.value === conversationId || voiceSessions.value.some((chat) => chat.conversationId === conversationId);
}

export interface RealtimeDeps {
  call: typeof rpc.call;
  openMicrophone(onSamples: SampleListener): Promise<Microphone>;
  /** Desktop: main arms the microphone for this page (a user gesture came first). */
  arm?(): Promise<void>;
  newOutput(): AudioContext;
}

const base64 = (bytes: Uint8Array) => { let text = ''; for (const byte of bytes) text += String.fromCharCode(byte); return btoa(text); };
const unbase64 = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

export class RealtimeCall {
  readonly conversationId: string;
  private readonly deps: RealtimeDeps;
  private sessionId: string | null = null;
  private mic: Microphone | null = null;
  private encoder: Pcm16Encoder | null = null;
  private pending: number[] = [];
  private output: AudioContext | null = null;
  /** The answer on its way to the other people in the call. */
  private relay: VoiceOut | null = null;
  private playing = new Set<AudioBufferSourceNode>();
  private playAt = 0;
  private answerStarted = 0; // output clock when the current answer began
  private closed = false;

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
    await this.deps.arm?.();
    const opened = await this.deps.call('calls.realtimeOpen', { conversationId: this.conversationId, ...(this.callId ? { callId: this.callId } : {}), ...(this.callId && this.there ? { there: true } : {}) });
    if (this.closed) { void this.deps.call('calls.realtimeClose', { sessionId: opened.sessionId }).catch(() => undefined); return; }
    this.sessionId = opened.sessionId;
    this.output = this.prepared ?? this.deps.newOutput();
    this.relay = openVoiceOut(this.conversationId, this.output);
    this.mic = await this.deps.openMicrophone((samples, rate) => this.capture(samples, rate));
    if (!this.closed) realtimePhase.value = 'listening';
    void this.pullLoop(onEnd);
  }

  stop(): void {
    if (this.closed) return;
    this.closed = true;
    this.mic?.close();
    this.mic = null;
    this.cut();
    this.relay?.close();
    const output = this.output ?? this.prepared;
    void output?.close().catch(() => undefined);
    this.output = null;
    if (this.sessionId) void this.deps.call('calls.realtimeClose', { sessionId: this.sessionId }).catch(() => undefined);
  }

  private capture(samples: Float32Array, rate: number): void {
    if (this.closed || !this.sessionId) return;
    this.encoder ??= new Pcm16Encoder(rate, REALTIME_RATE);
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
        if (!this.closed) { this.stop(); onEnd(fallbackLine('ended', 'talker')); }
        return;
      }
      for (const event of pull.events) this.handle(event);
      after = pull.next;
      if (pull.closed) { if (!this.closed) { this.stop(); onEnd(pull.closed); } return; }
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
    source.connect(output.destination);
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

const browserDeps: RealtimeDeps = {
  call: rpc.call,
  openMicrophone: (onSamples) => openMicrophone(onSamples),
  arm: bridge ? () => bridge!.armMedia(['audio']) : undefined,
  newOutput: () => new AudioContext({ sampleRate: REALTIME_RATE }),
};

let current: { stop(): void } | null = null;
let pendingLive: { conversationId: string; callId?: string } | null = null;
// Each outstanding calls.start remembers calls claimed by a newer winner, including
// the gap between LiveFailed and the voice conversation publishing its session.
const liveStartClaims = new Set<Set<string>>();

/** The answer audio's output, made and resumed synchronously inside the tap; null where audio cannot play. */
export function prepareRealtimeOutput(): AudioContext | null {
  try {
    const output = browserDeps.newOutput();
    void output.resume?.().catch(() => undefined);
    return output;
  } catch { return null; }
}

/** A prepared output no session took. */
export function discardRealtimeOutput(output: unknown): void {
  if (output && typeof (output as AudioContext).close === 'function') void (output as AudioContext).close().catch(() => undefined);
}

/** Starts realtime voice in `conversationId` on this device (from a tap); `onEnd` runs once it stops by itself; `callId`: the call it takes. */
export async function startRealtime(conversationId: string, onEnd: (reason?: string) => void, deps: RealtimeDeps = browserDeps, output?: AudioContext | null, callId?: string, there = false): Promise<void> {
  pendingLive = null;
  current?.stop();
  const call = new RealtimeCall(conversationId, deps, output, callId, there);
  current = call;
  realtimePhase.value = 'connecting'; // before the chat: the last call's phase never counts for this one
  setRealtime(conversationId, callId);
  setCallMuted(false);
  const ended = (reason?: string) => { if (current === call) { current = null; setRealtime(null); setCallMuted(false); } onEnd(reason); };
  try {
    await call.start(ended);
  } catch (error) {
    call.stop();
    if (current === call) { current = null; setRealtime(null); setCallMuted(false); }
    throw error;
  }
}

/** The engines whose voice a device carries over WebRTC (shared/model/call-live.ts TRANSPORT 'webrtc'). */
const WEBRTC: readonly VoiceEngineId[] = ['codex-live', 'gpt-live'];

/** A WebRTC start that did not connect; `callId`: the call it opened (the fallback takes it). */
export class LiveFailed extends Error {
  readonly callId: string;
  constructor(message: string, callId: string) {
    super(message);
    this.name = 'LiveFailed';
    this.callId = callId;
  }
}

/** A live voice the call should have run on, and why it did not (calls.voiceMiss). */
export interface LiveMiss { engine: VoiceEngineId; why: string }

/** 3.1.100: the line why this chat's call runs without its live voice (from calls.voiceMiss) – the call screen shows it. */
export const liveMiss = signal<{ conversationId: string; line: string } | null>(null);

/**
 * Whether a call in this chat runs on a WebRTC engine now and this page carries it ({engine}); or the live voice the
 * person expects cannot run here ({miss}: which and why – 3.1.100, never a silent free voice); null: none is expected.
 * Which one is expected the runtime says (calls.engines `expected`, engine-choice.ts expectedLive).
 */
export async function liveEngine(conversationId: string, call: typeof rpc.call = rpc.call): Promise<{ engine: VoiceEngineId } | { miss: LiveMiss } | null> {
  let offers: { engines: VoiceEngineOffer[]; auto: VoiceEngineId; expected?: VoiceEngineId };
  try { offers = await call('calls.engines', { conversationId }); } catch { return null; } // a runtime without live voice
  const expected = 'expected' in offers ? offers.expected : WEBRTC.includes(offers.auto) ? offers.auto : undefined; // an older PC: Auto's live pick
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
    .catch(() => { liveMiss.value = { conversationId, line: fallbackLine(miss.engine, 'talker') }; }); // an older PC: the plain line
}

/** The browser's parts of a media leg; `output`: the audio context made in the tap (its analysers drive the meters). */
export function browserMediaDeps(output: AudioContext | null): MediaLegDeps {
  return {
    call: rpc.call,
    on: rpc.on,
    peer: () => new RTCPeerConnection({ bundlePolicy: 'max-bundle' }) as unknown as LegPeer,
    // the app's one door to the microphone (lib/microphone.ts arms the desktop gate first); the leg stops the stream's tracks
    mic: async (constraints) => (await openMicrophone(undefined, { constraints })).stream,
    audio: () => new Audio() as unknown as LegAudio,
    meter: (stream) => analyserMeter(output, stream),
    calls: () => liveCalls.peek(),
    watchCalls: (fn) => effect(() => { void liveCalls.value; fn(); }),
    now: () => performance.now(),
    every: (ms, fn) => { const timer = setInterval(fn, ms); return () => clearInterval(timer); },
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}

/**
 * Starts the chat's call on a WebRTC voice engine (from a tap): opens or takes the call, then this device's media leg.
 * `onEnd` runs once the leg stops by itself (no reason: the call ended; TAKEN_OVER: another device took it). Throws
 * LiveFailed (with the call it opened) when the voice cannot connect.
 */
export async function startLive(conversationId: string, onEnd: (reason?: string) => void, output?: AudioContext | null, callId?: string, deps: MediaLegDeps = browserMediaDeps(output ?? null), there = false): Promise<void> {
  if (current) stopRealtime(); // Unpublish the stopped call before calls.start can fail or another session can start.
  const attempt = { conversationId, ...(callId ? { callId } : {}), ...(callId && there ? { there: true } : {}) };
  pendingLive = attempt;
  const newerClaims = new Set<string>();
  liveStartClaims.add(newerClaims);
  let started: ResultOf<'calls.start'>;
  try {
    started = await deps.call('calls.start', attempt);
  } catch (error) {
    if (pendingLive === attempt) pendingLive = null;
    throw error;
  } finally {
    liveStartClaims.delete(newerClaims);
  }
  if (pendingLive !== attempt) {
    discardRealtimeOutput(output);
    // Both attempts can get the same open call, even if the newer one fell back to voice.
    if (newerClaims.has(started.callId)) return;
    if (voiceSessions.peek().some((session) => session.callId === started.callId
      || (!session.callId && session.conversationId === conversationId))) return;
    const activeId = pendingLive?.callId ?? realtimeCallId.peek();
    const activeChat = pendingLive?.conversationId ?? realtimeChat.peek();
    if (activeId ? activeId !== started.callId : activeChat !== conversationId) {
      void deps.call('calls.end', { callId: started.callId }).catch(() => undefined);
    }
    return;
  }
  pendingLive = null;
  for (const claims of liveStartClaims) claims.add(started.callId);
  const failed = (message: string) => new LiveFailed(message, started.callId);
  if (started.voice && started.voice.transport !== 'webrtc') throw failed('The call runs on another voice.');
  if (started.joined) throw failed('This device is in the call beside another one.');
  let ended = false;
  let relay: VoiceOut | null = null;
  const session = { stop: () => { if (ended) return; ended = true; stopMedia(); relay?.close(); discardRealtimeOutput(output); void deps.call('calls.end', { callId: started.callId }).catch(() => undefined); } };
  current = session;
  realtimePhase.value = 'connecting'; // before the chat: the last call's phase never counts for this one
  setRealtime(conversationId, started.callId);
  setCallMuted(false);
  const release = () => { relay?.close(); if (current === session) { current = null; setRealtime(null); setCallMuted(false); } };
  relay = openVoiceOut(conversationId, output ?? null);
  const mix = relay;
  try {
    await startMedia(started.callId, started.holder, mix ? { ...deps, relay: (stream) => mix.tap(stream) } : deps, {
      phase: (phase) => { if (current === session) realtimePhase.value = phase; },
      ended: (reason) => { ended = true; release(); discardRealtimeOutput(output); onEnd(reason); },
    });
  } catch (error) {
    ended = true;
    release();
    throw failed((error as Error)?.message || 'The live voice did not connect.');
  }
}

export function stopRealtime(): void {
  pendingLive = null;
  const call = current;
  current = null;
  setRealtime(null);
  setCallMuted(false);
  call?.stop();
}
