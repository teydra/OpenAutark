// This device's media leg for a WebRTC voice engine: the browser's RTCPeerConnection carries the microphone (audio-devices.ts)
// to the provider and plays its voice on an audio element (setSinkId). The SDP offer goes to the runtime (calls.voiceOffer),
// which creates the provider call with its own credential – no key, token or provider address reaches this page. The runtime
// holds the sideband; the 'oai-events' channel marks when video may start. calls.voiceControl events are written to
// it, except our own: 'autark.output_cut' (an answer out of turn) mutes the voice here, 'autark.voice_ended' ends the leg,
// 'autark.voice_renew' offers again on a fresh peer connection over the same microphone, 'autark.mouth' opens or closes an
// agent's own voice beside this one (mouth-leg.ts; a cut never mutes a mouth). This connection stays the call's one ear, and
// its one eye: it offers a video line, on which the videos an agent chose go out (voice-sight.ts).
// Playback reports lost sound; mic-voice reports speech (PLAYBACK, MIC_LOUD).
// Mute disables the microphone track; the meters read microphone and voice through analysers; realtimePhase turns 'listening'
// once the connection is up. The leg ends when its connection fails, the call is gone from calls.live, or another device holds
// it (TAKEN_OVER). After a hang-up its connection stays a few seconds, silent both ways (quiet-line.ts).
// Owns: the peer connection, microphone, audio element, analysers and mouths of one leg. Never: provider protocol, keys, the
// call row (calls.start / calls.end are the caller's, realtime-call.ts).

import { effect } from '@preact/signals';
import { TAKEN_OVER } from '../../../shared/model/call.ts';
import { ARRIVAL, CUT_MAX_MS, MIC_LOUD, MOUTH, OUTPUT_CUT, PHONE_SOUND, PLAYBACK, VOICE_ENDED, VOICE_RENEW, type PlaybackEvent } from '../../../shared/model/call-voice-keys.ts';
import { fallbackLine } from '../../../shared/model/voice-line.ts';
import { CALL_LOST } from '../../../shared/voice/conversation-parts.ts';
import { onNative } from '../../pwa/native-port.ts';
import { choiceNow, rememberAudio } from './audio-devices.ts';
import { microphoneIn } from './call-sound.ts';
import type { LegAudio, LegChannel, LegEvents, LegPeer, LevelReader, MediaLegDeps } from './leg-peer.ts';
import { micMeter, playMeter, SPEAKER_FLOOR } from './levels.ts';
import { MicLine } from './mic-line.ts';
import { MicVoice } from './mic-voice.ts';
import { closePeer, Mouths, offerSdp, silence } from './mouth-leg.ts';
import { callMuted } from './mute.ts';
import { PlaybackWatch, type Repair } from './playback.ts';
import { lastTurnMs, QuietLine } from './quiet-line.ts';
import { roomHears } from './room-speech.ts';
import { METER_MS } from './speaking.ts';
import type { VoiceTap } from './voice-out.ts';
import type { VoiceSight } from './voice-sight.ts';
import { lineLost, offerSight } from './offer-sight.ts';
import { followCallVolume } from './call-volume.ts';

/** The voice counts as speaking until it was quiet this long. */
const QUIET_MS = 600;
/** A call that left calls.live for this long has ended (one missed list is no end). */
const GONE_MS = 2_500;
/** The runtime ends a cut after CUT_MAX_MS; this much later its word was lost on the way and the voice plays again. */
const CUT_LOST_MS = 2_000;

/** Reads a stream's level 0..1 (an AnalyserNode on the tap's output, or a test's fake). */
export { analyserMeter, METER_MS } from './speaking.ts';
export type { LegEvents, LevelReader, MediaLegDeps } from './leg-peer.ts';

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
  private cutAt = 0;
  private connected = false;
  private closed = false;
  /** Hung up: the connection lingers for the last words (hangUp), nothing else happens on it. */
  private hung = false;
  /** Ends a start that is under way (`start`); null: the voice is connected, a hang-up leaves last words to wait for. */
  private quit: (() => void) | null = null;
  private line: QuietLine | null = null;
  /** A removed PC loses even the silent last turn, so this one outlives hangUp's other listeners. */
  private offRemoval?: () => void;
  private seen = false;
  private goneAt = 0;
  private loudAt = 0;
  private speaking = false;
  /** The connection that is to replace this one (`renew`). */
  private renewing: LegPeer | null = null;
  private micLevel: LevelReader | null = null;
  private voiceLevel: LevelReader | null = null;
  /** The shared voice on its way to the other people in the call. */
  private tap: VoiceTap | null = null;
  private readonly off: Array<() => void> = [];
  /** The agents' own voices beside the shared one (F3). */
  private readonly mouths: Mouths;
  private readonly mics: MicLine;
  private readonly micVoice = new MicVoice();
  /** The speaker the sound was last sent to; empty: the default. */
  private speaker = '';
  private readonly sight: VoiceSight | undefined;
  private readonly playback: PlaybackWatch;

  /** `holder`: this device as the call names it (calls.start's holder). */
  constructor(callId: string, holder: string, deps: MediaLegDeps, events: LegEvents) {
    this.callId = callId;
    this.holder = holder;
    this.deps = deps;
    this.events = events;
    this.mouths = new Mouths(callId, deps);
    this.mics = new MicLine((constraints) => deps.mic(constraints), (next, wanted) => this.adopt(next, wanted));
    this.sight = deps.sight?.(callId);
    this.playback = new PlaybackWatch({
      now: deps.now,
      plays: (pc, audio) => this.connected && !this.closed && !this.hung && !this.cut && !this.renewing && this.pc === pc && this.audio === audio && !!audio.srcObject,
      changed: (still, ms, why, by) => {
        this.tell({ type: PLAYBACK, still, ms: Math.round(ms), ...(why ? { why } : {}), ...(by ? { by } : {}) } satisfies PlaybackEvent);
        if (still) deps.phone?.mend('still');
      },
      repair: (step) => { void this.replay(step); },
      counts: () => this.tell({ type: ARRIVAL }),
    });
  }

  /** Opens the microphone, offers, and plays the answer; throws when the voice cannot connect (the caller falls back), at once when the call ends meanwhile. */
  async start(): Promise<void> {
    this.offRemoval = onNative('pc.removed', ({ deviceId }) => {
      if (typeof deviceId === 'string' && deviceId && this.holder.startsWith(`${deviceId}/`)) this.end(CALL_LOST);
    });
    const ended = new Promise<never>((_, no) => { this.quit = () => no(new Error('The call ended while it started.')); });
    await Promise.race([this.connect(), ended]);
  }

  /** Ended while it connects: whatever opened meanwhile closes, and nothing more opens. */
  private going(): void {
    if (!this.closed) return;
    this.release();
    throw new Error('The call ended while it started.');
  }

  private async connect(): Promise<void> {
    const d = this.deps;
    this.stream = await this.mics.first();
    this.going();
    microphoneIn(this.stream, true);
    this.mics.watch(this.stream);
    const pc = d.peer();
    this.pc = pc;
    const audio = d.audio();
    audio.autoplay = true;
    this.audio = audio;
    const { output } = choiceNow();
    if (output) await this.sink(output);
    this.going();
    for (const track of this.stream.getAudioTracks()) { track.enabled = !callMuted.peek(); pc.addTrack(track, this.stream); }
    this.mics.start();
    this.micLevel = d.meter(this.stream);
    pc.ontrack = (event) => this.track(pc, event);
    this.channel = pc.createDataChannel('oai-events', { ordered: true });
    pc.onconnectionstatechange = () => this.state(pc.connectionState);
    const video = offerSight(this.sight, pc, this.channel, () => !this.closed && !this.hung && this.pc === pc);
    const sdp = await offerSdp(pc, d.wait);
    this.going();
    const answer = await d.call('calls.voiceOffer', { callId: this.callId, sdp });
    this.going();
    await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
    this.going();
    this.quit = null;
    video(answer.sdp);
    this.off.push(
      effect(() => { const muted = callMuted.value; for (const track of this.stream?.getAudioTracks() ?? []) track.enabled = !muted; }),
      d.on('calls.voiceControl', (data) => { if (data.callId === this.callId) this.control(data.event); }),
      d.every(METER_MS, () => this.measure()),
      d.watchCalls(() => this.watch()),
    );
    if (d.phone) this.off.push(d.phone.watch((state) => this.tell({ ...state, type: PHONE_SOUND })));
    if (d.turns) this.off.push(d.turns(this.callId));
    d.phone?.mend('connected'); // opening the microphone may have moved the sound
  }

  /** A word to the runtime about the voice's sound here. */
  private tell(event: Record<string, unknown>): void {
    void this.deps.call('calls.voiceEvents', { callId: this.callId, events: [event] }).catch(() => undefined); // an older PC drops it
  }

  /** Another microphone during the call (remembered for the next one too). */
  async setInput(input: string | undefined): Promise<void> {
    rememberAudio({ input });
    if (!this.closed && !this.hung) await this.mics.pick(input);
  }

  /** `next` takes the line and is the leg's microphone from that same step on; false: a later pick or a hang-up, and it is closed. */
  private adopt(next: MediaStream, wanted: boolean): Promise<boolean> {
    return this.mics.put(this.pc, next, wanted, () => !this.closed && !this.hung, () => {
      microphoneIn(next, true);
      microphoneIn(this.stream, false);
      for (const old of this.stream?.getAudioTracks() ?? []) old.stop();
      this.stream = next;
      this.mics.watch(next);
      this.micLevel = this.deps.meter(next);
      this.mouths.setMic(next);
      this.mics.carry(this.pc, next);
    });
  }

  /** Another speaker during the call (remembered for the next one too). */
  async setOutput(output: string | undefined): Promise<void> {
    rememberAudio({ output });
    await this.sink(output ?? '');
    await this.mouths.sink(this.speaker);
  }

  /** Ends the leg here: connection, microphone and playback (the call row is the caller's). */
  stop(): void {
    if (this.closed) return;
    this.closed = true;
    this.offRemoval?.();
    this.quit?.();
    this.mics.close();
    closePeer(this.renewing);
    for (const off of this.off.splice(0)) { try { off(); } catch { /* gone */ } }
    this.line?.close();
    this.mouths.closeAll();
    this.sight?.close();
    this.tap?.off();
    closePeer(this.pc, this.channel);
    this.release();
    micMeter.clear();
    playMeter.clear();
  }

  /** The voice's audio of the leg's peer connection plays (a renewed one's replaces the old). */
  private track(pc: LegPeer, event: { streams: readonly MediaStream[] }): void {
    const remote = event.streams[0] ?? null;
    if (!remote || !this.audio || this.closed || this.hung || this.pc !== pc) return;
    this.play(this.audio, remote);
    this.voiceLevel = this.deps.meter(remote);
    this.tap?.off();
    this.tap = this.deps.relay?.(remote) ?? null;
    this.tap?.mute(this.cut);
  }

  private play(audio: LegAudio, voice: MediaStream): void {
    audio.srcObject = voice;
    audio.muted = this.cut;
    followCallVolume(audio); // at the call's level (call-volume.ts, 8-1.18)
    void audio.play().catch(() => undefined);
  }

  /** The voice's sound stood still: it plays anew, on the same element or a fresh one. The voice itself goes on. */
  private async replay(step: Repair): Promise<void> {
    const { audio: old, pc } = this;
    const voice = old?.srcObject;
    if (!old || !voice || this.closed || this.hung) return;
    silence(old);
    if (step === 'element') {
      (this.audio = this.deps.audio()).autoplay = true;
      const { output } = choiceNow();
      if (output) await this.sink(output);
      if (this.closed || this.hung) return;
      void this.mouths.sink(this.speaker); // picked in another window just now: they go with the voice
    }
    if (this.audio && !this.audio.srcObject && this.pc === pc) this.play(this.audio, voice); // a new connection brings its own
  }

  /**
   * The runtime found the voice mute (VOICE_RENEW): a fresh peer connection on the same microphone offers again
   * (calls.voiceOffer {renew}); once its answer is set it takes over and the old connection closes. If it fails, the old
   * voice goes on as it was.
   */
  private async renew(): Promise<void> {
    if (this.closed || this.hung || this.renewing || !this.stream || !this.pc) return;
    const pc = this.deps.peer();
    this.renewing = pc;
    try {
      for (const track of this.stream.getAudioTracks()) pc.addTrack(track, this.stream);
      const tracks: Array<Parameters<NonNullable<LegPeer['ontrack']>>[0]> = []; // they come while the answer is set, before it takes over
      pc.ontrack = (event) => { if (this.pc === pc) this.track(pc, event); else tracks.push(event); };
      const channel = pc.createDataChannel('oai-events', { ordered: true });
      pc.onconnectionstatechange = () => { if (this.pc === pc) this.state(pc.connectionState); };
      const video = offerSight(this.sight, pc, channel, () => !this.closed && !this.hung && this.pc === pc);
      const sdp = await offerSdp(pc, this.deps.wait);
      const answer = await this.deps.call('calls.voiceOffer', { callId: this.callId, sdp, renew: true });
      if (this.closed || this.hung) { closePeer(pc, channel); return; } // hung up meanwhile: the old connection takes the last words
      await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
      if (this.closed || this.hung) { closePeer(pc, channel); return; }
      closePeer(this.pc, this.channel);
      this.pc = pc;
      this.channel = channel;
      video(answer.sdp);
      this.connected = pc.connectionState === 'connected';
      for (const event of tracks) this.track(pc, event);
      this.mics.carry(pc, this.stream);
    } catch {
      closePeer(pc);
    } finally {
      this.renewing = null; if (this.pc) this.state(this.pc.connectionState); // the old one may have failed meanwhile
    }
  }

  /**
   * The person hung up (F2, hand check 07.12.2026): the microphone sends silence and the voice is muted at once, but the
   * connection stays up for LAST_WORDS_MS, so the voice hears the end of the last turn and its transcript still comes – and
   * for the voice's silent last turn, when the runtime gives it one (`ms`: it said so; quiet-line.ts). Before the voice is
   * connected there are no last words: it ends.
   */
  hangUp(ms?: number): void {
    if (this.closed || this.hung) return;
    if (this.quit) { this.stop(); return; }
    this.hung = true;
    this.mics.close();
    closePeer(this.renewing);
    for (const track of this.stream?.getAudioTracks() ?? []) track.enabled = false;
    this.mute(true);
    for (const off of this.off.splice(0)) { try { off(); } catch { /* gone */ } } // the mute effect would enable the track again
    this.mouths.closeAll(); // they heard nothing: no last words to wait for
    this.sight?.close();
    micMeter.clear();
    playMeter.clear();
    this.line = new QuietLine(this.callId, this.deps, { peer: () => this.pc, letGo: () => this.release(), over: () => this.stop() }, ms);
  }

  private release(): void {
    microphoneIn(this.stream, false);
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.stream = null;
    silence(this.audio);
  }

  private async sink(output: string): Promise<void> {
    this.speaker = output;
    try { await this.audio?.setSinkId?.(output); } catch { if (output && choiceNow().output === output) rememberAudio({ output: undefined }); } // gone: the default
  }

  /** The runtime's control: mouths and stops act here, the voice's end ends the leg; anything else goes to the provider's data channel. */
  private control(event: unknown): void {
    if (!event || typeof event !== 'object') return;
    const one = event as { type?: unknown; on?: unknown; reason?: unknown; agentId?: unknown; open?: unknown };
    const agentId = typeof one.agentId === 'string' ? one.agentId : '';
    if (one.type === MOUTH) { if (agentId) this.mouths.turn(agentId, one.open === true, this.stream); return; }
    if (one.type === OUTPUT_CUT) {
      this.mute(one.on === true);
      if (this.cut) { playMeter.clear(); this.speak(false); }
      return;
    }
    // the runtime's voice ended while the call goes on: this leg is over, its owner goes on with the voice conversation
    if (one.type === VOICE_ENDED) { this.end(typeof one.reason === 'string' ? one.reason : fallbackLine('ended')); return; }
    // the runtime found the shared voice mute: offer again (a mouth is never renewed – the runtime closes it)
    if (one.type === VOICE_RENEW) { if (!agentId) void this.renew(); return; }
    if (one.type === ARRIVAL) { void this.arrival(); return; }
    // the call ended, and not by this device's own hang-up: over for the person now, the voice keeps the silent connection
    const ms = lastTurnMs(event);
    if (ms !== undefined) { if (ms) { this.hangUp(ms); this.events.ended(); } return; }
    if (this.channel?.readyState === 'open') { try { this.channel.send(JSON.stringify(event)); } catch { /* closed */ } }
  }

  /** The runtime asks whether the last answer had sound here (ARRIVAL). */
  private async arrival(): Promise<void> {
    const ms = this.pc && this.audio && this.connected && !this.cut && !this.renewing ? await this.playback.arrived(this.pc, this.audio) : undefined;
    if (ms !== undefined && !this.closed) this.tell({ type: ARRIVAL, ms: Math.round(ms) });
  }

  private mute(on: boolean): void {
    this.cut = on;
    this.cutAt = this.deps.now();
    if (this.audio) this.audio.muted = on;
    this.tap?.mute(on);
  }

  private state(state: string): void {
    if (this.closed || (this.renewing && state !== 'connected')) return; // the next connection is on its way
    // nobody hears the person before this: only now is the call "listening" (until then the screens say "Connecting…")
    if (state === 'connected') { if (!this.connected && !this.speaking) this.events.phase('listening'); this.connected = true; return; }
    if (state === 'failed' || (state === 'closed' && this.connected)) { const { pc } = this; lineLost(this.hung ? undefined : this.callId, this.deps.call, () => { if (this.pc === pc) this.end(fallbackLine('ended')); }); }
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
    if (this.cut && now - this.cutAt >= CUT_MAX_MS + CUT_LOST_MS) this.mute(false);
    this.playback.tick(this.pc, this.audio);
    this.mouths.look();
    this.mics.follow();
    if ((choiceNow().output ?? '') !== this.speaker) void this.setOutput(choiceNow().output); // picked in another window
    const mic = callMuted.peek() ? undefined : this.micLevel?.();
    micMeter.push(mic ?? 0, now);
    roomHears(this.callId, this.mics.settled() ? mic : undefined, now); // words only from the microphone the person chose
    // the loudest voice playing: the shared one or a mouth
    const voice = Math.max(this.cut ? 0 : (this.voiceLevel?.() ?? 0), this.mouths.level());
    if (voice >= SPEAKER_FLOOR) { this.loudAt = now; this.speak(true); } else if (this.speaking && now - this.loudAt >= QUIET_MS) this.speak(false);
    if (this.micVoice.speaks(mic, now, this.loudAt) && this.connected) this.tell({ type: MIC_LOUD });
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

/** The page has what a WebRTC leg needs. */
export function canStartMedia(): boolean {
  return typeof RTCPeerConnection !== 'undefined' && typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
}

let current: MediaLeg | null = null;

/** Starts this device's leg for the running call `callId` (its `holder` from calls.start); the one before ends. */
export async function startMedia(callId: string, holder: string, deps: MediaLegDeps, events: LegEvents): Promise<MediaLeg> {
  current?.stop();
  const leg = new MediaLeg(callId, holder, deps, { phase: events.phase, ended: (reason) => { if (current === leg) current = null; events.ended(reason); } });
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
