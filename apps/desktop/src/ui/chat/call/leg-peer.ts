// What a voice's leg on this device needs of the browser: a peer connection, its event channel and an audio element.
// media-leg.ts, mouth-leg.ts, playback.ts and voice-sight.ts share these shapes, and a test gives fakes of them.
// Owns: the shapes. Never: a connection.

/** The part of RTCPeerConnection the leg uses (the browser's, or a test's fake). */
export interface LegPeer {
  readonly localDescription: { sdp: string } | null;
  readonly iceGatheringState: string;
  readonly connectionState: string;
  onicegatheringstatechange: (() => void) | null;
  onconnectionstatechange: (() => void) | null;
  ontrack: ((event: { track: MediaStreamTrack; streams: readonly MediaStream[] }) => void) | null;
  addTrack(track: MediaStreamTrack, stream: MediaStream): unknown;
  addTransceiver?(kind: 'video', init: RTCRtpTransceiverInit): RTCRtpTransceiver;
  createDataChannel(label: string, init?: { ordered?: boolean }): LegChannel;
  createOffer(): Promise<{ type: string; sdp?: string }>;
  setLocalDescription(description: { type: string; sdp?: string }): Promise<void>;
  setRemoteDescription(description: { type: 'answer'; sdp: string }): Promise<void>;
  /** What the connection counts (playback.ts reads the samples played); absent: nothing is judged. */
  getStats?(): Promise<{ forEach(fn: (one: { type?: string; kind?: string; totalSamplesReceived?: number; totalAudioEnergy?: number }) => void): void }>;
  close(): void;
}

export interface LegChannel { readonly readyState: string; send(data: string): void; close(): void }

/** The audio element the voice plays on. */
export interface LegAudio { srcObject: MediaStream | null; muted: boolean; autoplay: boolean; readonly paused?: boolean; readonly error?: unknown; readonly volume?: number; play(): Promise<void>; pause(): void; setSinkId?(id: string): Promise<void> }
