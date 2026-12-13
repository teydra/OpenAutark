// One open microphone for dictation, voice conversations, realtime voice and the record widget: the MediaStream (for a
// level meter, a call) and, when asked, raw sample blocks. On the desktop it arms main's media gate itself
// (WorkforceDesktopApi.armMedia: the window may open the microphone for 15 s) right before it asks.
// D13: the blocks come from an AudioWorklet (lib/pcm-worklet.ts, bundled as its own file – the app
// CSP allows it as 'self'), so a busy UI thread never drops audio; a ScriptProcessorNode is the fallback where the worklet
// cannot load. A caller may ask for a sample rate (dictation: 16 kHz – the browser resamples with proper
// filtering); a device that refuses it gets its own rate (the caller's encoder resamples). F23: given a stream that is
// already open (a recorder's, for the live words of blocks/ui/live-words.ts) it only listens to it – one microphone for
// both – and leaves its tracks to their owner.
// Einfach-Runde 29.11.2026: one recording path (lib/microphone.ts → shared/voice/wav.ts), WAV only, silence checked once.
// This file is the app's one door to the microphone; the graph itself is shared/voice/capture.ts (which the floating button's
// page, with no imports, carries as source), the files are written by shared/voice/wav.ts. MediaRecorder stays only for video.
// Owns: arming the gate, the app's worklet and the options. Never: encodes or sends audio (callers do, see lib/pcm.ts),
// never keeps the microphone open after close().

import { openCapture, microphoneConstraints as constraints } from '../../shared/voice/capture.ts';
import { PCM_TAP, PCM_TAP_MODULE } from './pcm-worklet.ts';
import { bridge } from './platform.ts';

export interface Microphone {
  readonly stream: MediaStream;
  close(): void;
}

/** Called for every audio block with its sample rate (default ≈ 85 ms at 48 kHz). */
export type SampleListener = (samples: Float32Array, sampleRate: number) => void;

export interface MicrophoneOptions {
  /** The rate the blocks should have (the device's when it cannot be had). */
  sampleRate?: number;
  /** Block length in milliseconds (default: 4096 frames). */
  blockMs?: number;
  /** An open stream to listen to instead of opening the microphone; close() leaves its tracks running. */
  stream?: MediaStream;
  /** Plain capture without echo cancellation, noise suppression and gain control. On Android these make the WebView record
   *  as a call (VOICE_COMMUNICATION: the phone switches to call mode and dims other apps); dictation only needs the voice. */
  plain?: boolean;
  /** More audio constraints, e.g. a chosen device (blocks/ui/recorder.ts). */
  constraints?: MediaTrackConstraints;
}

/** The constraints a microphone is opened with: the voice-call set, or (plain) none of the processing. */
export function microphoneConstraints(plain: boolean | undefined): MediaTrackConstraints {
  return constraints(plain);
}

function captureOptions(onSamples?: SampleListener, options: MicrophoneOptions = {}) {
  return {
    ...(onSamples ? { onSamples } : {}),
    ...(options.sampleRate ? { sampleRate: options.sampleRate } : {}),
    ...(options.blockMs ? { blockMs: options.blockMs } : {}),
    ...(options.stream ? { stream: options.stream } : {}),
    mediaDevices: typeof navigator === 'undefined' ? undefined : navigator.mediaDevices,
    arm: () => bridge?.armMedia(['audio']),
    constraints: constraints(options.plain, options.constraints as Record<string, unknown> | undefined),
    worklet: { module: PCM_TAP_MODULE, name: PCM_TAP },
  };
}

/** Opens the microphone (armed first on the desktop). `onSamples` adds the processing graph; without it only the stream is opened. */
export async function openMicrophone(onSamples?: SampleListener, options?: MicrophoneOptions): Promise<Microphone> {
  const capture = await openCapture(captureOptions(onSamples, options));
  return { stream: capture.stream as MediaStream, close: () => capture.close() };
}

/** Only the absence of a default microphone permits a call to start without sending audio. */
export async function openCallMicrophone(onSamples?: SampleListener, options?: Pick<MicrophoneOptions, 'sampleRate' | 'blockMs' | 'constraints'>): Promise<Microphone | null> {
  const capture = await openCapture({ ...captureOptions(onSamples, options), allowMissing: true });
  if (!capture) return null;
  const stream = capture.stream as MediaStream;
  const track = stream.getAudioTracks()[0];
  if (!track || track.readyState === 'ended') {
    capture.close();
    throw new Error('The microphone did not start.');
  }
  return { stream, close: () => capture.close() };
}

/** A failed input must reach the caller instead of triggering another voice engine's microphone request. */
export class MicrophoneFailure extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error && cause.message || 'The microphone did not start.', { cause });
    this.name = 'MicrophoneFailure';
  }
}
