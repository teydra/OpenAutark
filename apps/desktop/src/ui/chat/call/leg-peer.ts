// What a voice's leg on this device needs: of the browser a peer connection, its event channel and an audio element, and of
// the page what MediaLegDeps names. media-leg.ts, mouth-leg.ts, playback.ts, mic-line.ts and voice-sight.ts share these shapes,
// and a test gives fakes of them.
// Owns: the shapes. Never: a connection.

import type { LiveCall } from '../../../shared/model/call.ts';
import type { rpc } from '../../lib/rpc.ts';
import type { PhoneSound } from './phone-sound.ts';
import type { SilentTrack } from './quiet-line.ts';
import type { VoiceTap } from './voice-out.ts';
import type { VoiceSight } from './voice-sight.ts';

/** The part of RTCPeerConnection the leg uses (the browser's, or a test's fake). */
export interface LegPeer {
  readonly localDescription: { sdp: string } | null;
  readonly iceGatheringState: string;
  readonly connectionState: string;
  onicegatheringstatechange: (() => void) | null;
  onconnectionstatechange: (() => void) | null;
  ontrack: ((event: { track: MediaStreamTrack; streams: readonly MediaStream[] }) => void) | null;
  addTrack(track: MediaStreamTrack, stream: MediaStream): unknown;
  /** What it sends; the microphone's sender is found in it (mic-line.ts). */
  getSenders?(): readonly LegSender[];
  addTransceiver?(kind: 'video', init: RTCRtpTransceiverInit): RTCRtpTransceiver;
  createDataChannel(label: string, init?: { ordered?: boolean }): LegChannel;
  createOffer(): Promise<{ type: string; sdp?: string }>;
  setLocalDescription(description: { type: string; sdp?: string }): Promise<void>;
  setRemoteDescription(description: { type: 'answer'; sdp: string }): Promise<void>;
  /** What the connection counts (playback.ts reads the samples played); absent: nothing is judged. */
  getStats?(): Promise<{ forEach(fn: (one: { type?: string; kind?: string; totalSamplesReceived?: number; totalAudioEnergy?: number }) => void): void }>;
  close(): void;
}

/** What puts a track on the line (RTCRtpSender). */
export interface LegSender { readonly track: MediaStreamTrack | null; replaceTrack(track: MediaStreamTrack): Promise<void> }

export interface LegChannel { onmessage?: ((event: MessageEvent) => void) | null; readonly readyState: string; send(data: string): void; close(): void }

/** The audio element the voice plays on. */
export interface LegAudio { srcObject: MediaStream | null; muted: boolean; autoplay: boolean; readonly paused?: boolean; readonly error?: unknown; readonly volume?: number; play(): Promise<void>; pause(): void; setSinkId?(id: string): Promise<void> }

/** Reads a stream's level 0..1 (an AnalyserNode on the tap's output, or a test's fake). */
export type LevelReader = () => number;

export interface MediaLegDeps {
  call: typeof rpc.call;
  on: typeof rpc.on;
  peer(): LegPeer;
  mic(constraints: MediaTrackConstraints): Promise<MediaStream>;
  audio(): LegAudio;
  /** A level reader on a stream (null: no meters here). */
  meter(stream: MediaStream): LevelReader | null;
  /** Sends a voice that plays here on to the people in the call (voice-out.ts); absent: nobody is there to hear it. */
  relay?(stream: MediaStream): VoiceTap | null;
  /** The video line to the voice; absent: it gets sound only. */
  sight?(callId: string): VoiceSight;
  /** A track of silence for the last turn (quiet-line.ts); absent or null: the connection ends with the last words. */
  silent?(): SilentTrack | null;
  /** The phone's own word on the sound (phone-sound.ts); absent: no phone. */
  phone?: PhoneSound;
  /** Sends the turns at the call's microphone to the PC (turn-feed.ts), until its end is called. */
  turns?(callId: string): () => void;
  /** The running and ringing calls (call-notices.ts liveCalls). */
  calls(): readonly LiveCall[];
  watchCalls(fn: () => void): () => void;
  now(): number;
  every(ms: number, fn: () => void): () => void;
  wait(ms: number): Promise<void>;
}

export interface LegEvents {
  /** The phase for the call card. */
  phase(phase: 'connecting' | 'listening' | 'speaking'): void;
  /** The leg ended by itself (reason: why; TAKEN_OVER: another device took the call – no fallback). */
  ended(reason?: string): void;
}
