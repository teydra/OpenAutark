// Calls rebuilt (DESIGN 07.12.2026 §5.2, package P4b): this device's media leg for a WebRTC voice engine (codex-live,
// gpt-live). The browser's RTCPeerConnection carries the microphone (the remembered input, audio-devices.ts) to the
// provider and plays its voice on an audio element (the remembered output, setSinkId). The SDP offer goes to the runtime
// (calls.voiceOffer), which creates the provider call with its own credential and returns the answer – no key, token
// or provider address ever reaches this page. The runtime holds the sideband (what is heard and said, hand-overs), so the
// 'oai-events' data channel is opened only because Live expects it; events the runtime sends as calls.voiceControl are
// written to it, except 'autark.output_cut' – a stop – which mutes the voice right here and 'autark.voice_ended', which
// ends the leg (the call goes on in the free voice), and 'autark.voice_renew' – a mute voice – which offers again on a fresh
// peer connection over the same microphone (renew); none of them reaches the provider.
// F3 mouths: 'autark.mouth' opens or closes an agent's own voice beside this one (mouth-leg.ts); a stop never mutes a mouth,
// the runtime closes it. This connection stays the call's one ear.
// Mute (mute.ts) disables the microphone track; the call card's meters (levels.ts) read the microphone and the voice
// through analysers on the output made in the tap; realtimePhase turns 'listening' once the connection is up (an answer set
// is not yet a connection) and then follows the voice's level.
// The leg ends when its connection fails, when the call is gone from calls.live (ended elsewhere), or when another device
// holds it (TAKEN_OVER, no fallback).
// Decision: no trickle – the offer goes out once gathering is complete or after GATHER_MS with the candidates it has
// (Live's media server is ICE-lite with public candidates; the runtime posts the SDP once).
// Owns: the peer connection, microphone, audio element, analysers and mouths of one leg. Never: provider protocol, keys, the call row
// (calls.start / calls.end are the caller's, realtime-call.ts).

import { effect } from '@preact/signals';
import { TAKEN_OVER } from '../../../shared/model/call.ts';
import { LAST_WORDS_MS, VOICE_ENDED, VOICE_RENEW } from '../../../shared/model/call-live.ts';
import { MOUTH, OUTPUT_CUT } from '../../../shared/model/call-voice-keys.ts';
import { fallbackLine } from '../../../shared/model/voice-line.ts';
import type { LiveCall } from '../../../shared/model/call.ts';
import { meterLevel, rms } from '../../lib/pcm.ts';
import { MicrophoneFailure } from '../../lib/microphone.ts';
import type { rpc } from '../../lib/rpc.ts';
import { audioChoice, devices, inputConstraints, rememberAudio } from './audio-devices.ts';
import { micMeter, playMeter, SPEAKER_FLOOR } from './levels.ts';
import { Mouths } from './mouth-leg.ts';
import { callMuted } from './mute.ts';
import type { VoiceTap } from './voice-out.ts';

export { devices };

/** How long the offer waits for its candidates. */
export const GATHER_MS = 1_000;
/** How often the meters read the analysers. */
export const METER_MS = 50;
/** The voice counts as speaking until it was quiet this long. */
const QUIET_MS = 600;
/** A call that left calls.live for this long has ended (one missed list is no end). */
const GONE_MS = 2_500;

/** The part of RTCPeerConnection the leg uses (the browser's, or a test's fake). */
export interface LegPeer {
  readonly localDescription: { sdp: string } | null;
  readonly iceGatheringState: string;
  readonly connectionState: string;
  onicegatheringstatechange: (() => void) | null;
  onconnectionstatechange: (() => void) | null;
  ontrack: ((event: { track: MediaStreamTrack; streams: readonly MediaStream[] }) => void) | null;
  addTrack(track: MediaStreamTrack, stream: MediaStream): unknown;
  createDataChannel(label: string, init?: { ordered?: boolean }): LegChannel;
  createOffer(): Promise<{ type: string; sdp?: string }>;
  setLocalDescription(description: { type: string; sdp?: string }): Promise<void>;
  setRemoteDescription(description: { type: 'answer'; sdp: string }): Promise<void>;
  close(): void;
}

export interface LegChannel { readonly readyState: string; send(data: string): void; close(): void }

/** The audio element the voice plays on. */
export interface LegAudio { srcObject: MediaStream | null; muted: boolean; autoplay: boolean; play(): Promise<void>; pause(): void; setSinkId?(id: string): Promise<void> }

/** Reads a stream's level 0..1 (an AnalyserNode on the tap's output, or a test's fake). */
export type LevelReader = () => number;

export interface MediaLegDeps {
  call: typeof rpc.call;
  on: typeof rpc.on;
  peer(): LegPeer;
  mic(constraints: MediaTrackConstraints): Promise<MediaStream | null>;
  /** Desktop: main arms the microphone for this page (a user gesture came first). */
  arm?(): Promise<void>;
  audio(): LegAudio;
  /** A level reader on a stream (null: no meters here). */
  meter(stream: MediaStream): LevelReader | null;
  /** Sends a voice that plays here on to the people in the call (voice-out.ts); absent: nobody is there to hear it. */
  relay?(stream: MediaStream): VoiceTap | null;
  /** The running and ringing calls (call-notices.ts liveCalls). */
  calls(): readonly LiveCall[];
  watchCalls(fn: () => void): () => void;
  now(): number;
  every(ms: number, fn: () => void): () => void;
  wait(ms: number): Promise<void>;
}

export interface LegEvents {
  /** The input the peer connections can clone, also after switching microphones. */
  input?(stream: MediaStream): void;
  /** The phase for the call card. */
  phase(phase: 'connecting' | 'listening' | 'speaking'): void;
  /** The leg ended by itself (reason: why; TAKEN_OVER: another device took the call – no fallback). */
  ended(reason?: string): void;
}

export class MediaLeg {
  readonly callId: string;
  private readonly holder: string;
  private readonly deps: MediaLegDeps;
  private readonly events: LegEvents;
  private pc: LegPeer | null = null;
  private channel: LegChannel | null = null;
  private stream: MediaStream | null = null;
  private audio: LegAudio | null = null;
  private cut = false;
  private connected = false;
  private closed = false;
  /** Hung up: the connection lingers for the last words (hangUp), nothing else happens on it. */
  private hung = false;
  private seen = false;
  private goneAt = 0;
  private loudAt = 0;
  private speaking = false;
  private renewing = false;
  private micLevel: LevelReader | null = null;
  private voiceLevel: LevelReader | null = null;
  /** The shared voice on its way to the other people in the call. */
  private tap: VoiceTap | null = null;
  private readonly off: Array<() => void> = [];
  /** The agents' own voices beside the shared one (F3). */
  private readonly mouths: Mouths;

  /** `holder`: this device as the call names it (calls.start's holder). */
  constructor(callId: string, holder: string, deps: MediaLegDeps, events: LegEvents) {
    this.callId = callId;
    this.holder = holder;
    this.deps = deps;
    this.events = events;
    this.mouths = new Mouths(callId, deps, (pc) => this.offerSdp(pc));
  }

  /** Opens the microphone, offers, and plays the answer; throws when the voice cannot connect (the caller falls back). */
  async start(): Promise<void> {
    const d = this.deps;
    const choice = audioChoice();
    try {
      await d.arm?.();
      this.stream = await d.mic(inputConstraints(choice.input)).catch(async (error: unknown) => {
        const name = (error as { name?: string } | null)?.name;
        if (!choice.input || (name !== 'NotFoundError' && name !== 'OverconstrainedError')) throw error;
        rememberAudio({ input: undefined }); // the chosen microphone is gone: the default, and it stays so
        return d.mic(inputConstraints(undefined));
      });
    } catch (error) { throw new MicrophoneFailure(error); }
    if (!this.stream) throw new Error('No microphone found.'); // the voice conversation can listen instead
    if (this.closed) { this.release(); throw new Error('The call ended while it started.'); }
    this.events.input?.(this.stream);
    const pc = d.peer();
    this.pc = pc;
    const audio = d.audio();
    audio.autoplay = true;
    this.audio = audio;
    if (choice.output) await this.sink(choice.output);
    for (const track of this.stream.getAudioTracks()) { track.enabled = !callMuted.peek(); pc.addTrack(track, this.stream); }
    this.micLevel = d.meter(this.stream);
    pc.ontrack = (event) => this.track(pc, event);
    this.channel = pc.createDataChannel('oai-events', { ordered: true });
    pc.onconnectionstatechange = () => this.state(pc.connectionState);
    const sdp = await this.offerSdp(pc);
    const answer = await d.call('calls.voiceOffer', { callId: this.callId, sdp });
    if (this.closed) throw new Error('The call ended while it started.');
    await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
    this.off.push(
      effect(() => { const muted = callMuted.value; for (const track of this.stream?.getAudioTracks() ?? []) track.enabled = !muted; }),
      d.on('calls.voiceControl', (data) => { if (data.callId === this.callId) this.control(data.event); }),
      d.every(METER_MS, () => this.measure()),
      d.watchCalls(() => this.watch()),
    );
  }

  /** Another microphone during the call (remembered for the next one too). */
  async setInput(input: string | undefined): Promise<void> {
    rememberAudio({ input });
    const pc = this.pc;
    if (!pc || this.closed) return;
    const next = await this.deps.mic(inputConstraints(input));
    if (!next) throw new Error('No microphone found.');
    if (this.closed) { for (const track of next.getAudioTracks()) track.stop(); return; }
    const track = next.getAudioTracks()[0];
    const senders = (pc as unknown as { getSenders?(): Array<{ track: MediaStreamTrack | null; replaceTrack(track: MediaStreamTrack): Promise<void> }> }).getSenders?.() ?? [];
    const sender = senders.find((one) => one.track?.kind === 'audio');
    if (!track || !sender) { for (const one of next.getAudioTracks()) one.stop(); return; }
    track.enabled = !callMuted.peek();
    await sender.replaceTrack(track);
    for (const old of this.stream?.getAudioTracks() ?? []) old.stop();
    this.stream = next;
    this.events.input?.(next);
    this.micLevel = this.deps.meter(next);
    this.mouths.setMic(next);
  }

  /** Another speaker during the call (remembered for the next one too). */
  async setOutput(output: string | undefined): Promise<void> {
    rememberAudio({ output });
    await this.sink(output ?? '');
    await this.mouths.sink(output ?? '');
  }

  /** Ends the leg here: connection, microphone and playback (the call row is the caller's). */
  stop(): void {
    if (this.closed) return;
    this.closed = true;
    for (const off of this.off.splice(0)) { try { off(); } catch { /* gone */ } }
    this.mouths.closeAll();
    this.tap?.off();
    try { this.channel?.close(); } catch { /* closed */ }
    try { this.pc?.close(); } catch { /* closed */ }
    this.release();
    micMeter.clear();
    playMeter.clear();
  }

  /** The voice's audio of the leg's peer connection plays (a renewed one's replaces the old). */
  private track(pc: LegPeer, event: { streams: readonly MediaStream[] }): void {
    const remote = event.streams[0] ?? null;
    const audio = this.audio;
    if (!remote || !audio || this.closed || this.pc !== pc) return;
    audio.srcObject = remote;
    audio.muted = this.cut;
    void audio.play().catch(() => undefined);
    this.voiceLevel = this.deps.meter(remote);
    this.tap?.off();
    this.tap = this.deps.relay?.(remote) ?? null;
    this.tap?.mute(this.cut);
  }

  /**
   * The runtime found the voice mute (VOICE_RENEW): a fresh peer connection on the same microphone offers again
   * (calls.voiceOffer {renew}); once its answer is set it takes over and the old connection closes. If it fails, the old
   * voice goes on as it was.
   */
  private async renew(): Promise<void> {
    if (this.closed || this.hung || this.renewing || !this.stream || !this.pc) return;
    this.renewing = true;
    const pc = this.deps.peer();
    try {
      for (const track of this.stream.getAudioTracks()) pc.addTrack(track, this.stream);
      pc.ontrack = (event) => this.track(pc, event);
      const channel = pc.createDataChannel('oai-events', { ordered: true });
      pc.onconnectionstatechange = () => { if (this.pc === pc) this.state(pc.connectionState); };
      const sdp = await this.offerSdp(pc);
      const answer = await this.deps.call('calls.voiceOffer', { callId: this.callId, sdp, renew: true });
      if (this.closed || this.hung) { pc.close(); return; } // hung up meanwhile: the old connection takes the last words
      await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
      const old = this.pc;
      const oldChannel = this.channel;
      old.onconnectionstatechange = null; // its close is no lost voice
      old.ontrack = null;
      this.pc = pc;
      this.channel = channel;
      this.connected = pc.connectionState === 'connected';
      try { oldChannel?.close(); } catch { /* closed */ }
      try { old.close(); } catch { /* closed */ }
    } catch {
      try { pc.close(); } catch { /* closed */ }
    } finally {
      this.renewing = false;
    }
  }

  /**
   * The person hung up (F2, hand check 07.12.2026): the microphone sends silence and the voice is muted at once, but the
   * connection stays up for LAST_WORDS_MS, so the voice hears the end of the last turn and its transcript still comes.
   */
  hangUp(): void {
    if (this.closed || this.hung) return;
    this.hung = true;
    for (const track of this.stream?.getAudioTracks() ?? []) track.enabled = false;
    this.cut = true;
    if (this.audio) this.audio.muted = true;
    this.tap?.mute(true);
    for (const off of this.off.splice(0)) { try { off(); } catch { /* gone */ } } // the mute effect would enable the track again
    this.mouths.closeAll(); // they heard nothing: no last words to wait for
    micMeter.clear();
    playMeter.clear();
    void this.deps.wait(LAST_WORDS_MS).catch(() => undefined).then(() => this.stop());
  }

  private release(): void {
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.stream = null;
    if (this.audio) { this.audio.pause(); this.audio.srcObject = null; }
  }

  private async sink(output: string): Promise<void> {
    try { await this.audio?.setSinkId?.(output); } catch { if (output) rememberAudio({ output: undefined }); } // gone: the default
  }

  /** A connection's offer once its candidates are gathered. */
  private async offerSdp(pc: LegPeer): Promise<string> {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await this.gathered(pc);
    return pc.localDescription?.sdp ?? offer.sdp ?? '';
  }

  private async gathered(pc: LegPeer): Promise<void> {
    if (pc.iceGatheringState === 'complete') return;
    await Promise.race([
      new Promise<void>((resolve) => { pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') resolve(); }; }),
      this.deps.wait(GATHER_MS),
    ]);
    pc.onicegatheringstatechange = null;
  }

  /** The runtime's control: mouths and stops act here, the voice's end ends the leg; anything else goes to the provider's data channel. */
  private control(event: unknown): void {
    if (!event || typeof event !== 'object') return;
    const one = event as { type?: unknown; on?: unknown; reason?: unknown; agentId?: unknown; open?: unknown };
    const agentId = typeof one.agentId === 'string' ? one.agentId : '';
    if (one.type === MOUTH) { if (agentId) this.mouths.turn(agentId, one.open === true, this.stream); return; }
    if (one.type === OUTPUT_CUT) {
      this.cut = one.on === true;
      if (this.audio) this.audio.muted = this.cut;
      this.tap?.mute(this.cut);
      if (this.cut) { playMeter.clear(); this.speak(false); }
      return;
    }
    // the runtime's voice ended while the call goes on: this leg is over, its owner goes on with the voice conversation
    if (one.type === VOICE_ENDED) { this.end(typeof one.reason === 'string' ? one.reason : fallbackLine('ended', 'talker')); return; }
    // the runtime found the shared voice mute: offer again (a mouth is never renewed – the runtime closes it)
    if (one.type === VOICE_RENEW) { if (!agentId) void this.renew(); return; }
    if (this.channel?.readyState === 'open') { try { this.channel.send(JSON.stringify(event)); } catch { /* closed */ } }
  }

  private state(state: string): void {
    if (this.closed) return;
    // nobody hears the person before this: only now is the call "listening" (until then the screens say "Connecting…")
    if (state === 'connected') { if (!this.connected && !this.speaking) this.events.phase('listening'); this.connected = true; return; }
    if (state === 'failed' || (state === 'closed' && this.connected)) this.end(fallbackLine('ended', 'talker'));
  }

  /** The call left calls.live (ended) or another device holds it. */
  private watch(): void {
    if (this.closed) return;
    const call = this.deps.calls().find((one) => one.callId === this.callId);
    const now = this.deps.now();
    if (call) {
      this.seen = true;
      this.goneAt = 0;
      if (call.state === 'running' && call.holder && call.holder !== this.holder) this.end(TAKEN_OVER);
      return;
    }
    if (!this.seen) return;
    if (!this.goneAt) { this.goneAt = now; return; }
    if (now - this.goneAt >= GONE_MS) this.end();
  }

  private measure(): void {
    if (this.closed) return;
    const now = this.deps.now();
    if (this.goneAt) this.watch();
    const mic = callMuted.peek() ? 0 : (this.micLevel?.() ?? 0);
    micMeter.push(mic, now);
    // the loudest voice playing: the shared one or a mouth
    const voice = Math.max(this.cut ? 0 : (this.voiceLevel?.() ?? 0), this.mouths.level());
    if (voice >= SPEAKER_FLOOR) { this.loudAt = now; this.speak(true); } else if (this.speaking && now - this.loudAt >= QUIET_MS) this.speak(false);
    if (this.speaking) playMeter.queue(voice, now, METER_MS); // queued audio reads as "Speaking" (playMeter.playing): silence queues nothing
  }

  private speak(on: boolean): void {
    if (this.speaking === on) return;
    this.speaking = on;
    this.events.phase(on ? 'speaking' : 'listening');
  }

  private end(reason?: string): void {
    if (this.closed) return;
    if (this.hung) { this.stop(); return; } // the person hung up: no other end to report
    this.stop();
    this.events.ended(reason);
  }
}

/** The level of a stream through an analyser on `output` (not connected to its speakers: the audio element plays). */
export function analyserMeter(output: AudioContext | null, stream: MediaStream): LevelReader | null {
  if (!output) return null;
  try {
    const source = output.createMediaStreamSource(stream);
    const analyser = output.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    return () => { analyser.getFloatTimeDomainData(samples); return meterLevel(rms(samples)); };
  } catch { return null; }
}

/** The page has what a WebRTC leg needs. */
export function canStartMedia(): boolean {
  return typeof RTCPeerConnection !== 'undefined' && typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
}

let current: MediaLeg | null = null;

/** Starts this device's leg for the running call `callId` (its `holder` from calls.start); the one before ends. */
export async function startMedia(callId: string, holder: string, deps: MediaLegDeps, events: LegEvents): Promise<MediaLeg> {
  current?.stop();
  const leg = new MediaLeg(callId, holder, deps, { ...events, ended: (reason) => { if (current === leg) current = null; events.ended(reason); } });
  current = leg;
  try {
    await leg.start();
    return leg;
  } catch (error) {
    leg.stop();
    if (current === leg) current = null;
    throw error;
  }
}

/** Ends this device's leg, if one runs. */
export function stopMedia(): void {
  const leg = current;
  current = null;
  leg?.hangUp();
}

/** Another microphone: remembered, and the running leg switches to it. */
export async function setInput(input: string | undefined): Promise<void> {
  if (current) await current.setInput(input); else rememberAudio({ input });
}

/** Another speaker: remembered, and the running leg plays on it. */
export async function setOutput(output: string | undefined): Promise<void> {
  if (current) await current.setOutput(output); else rememberAudio({ output });
}
