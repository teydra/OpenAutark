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
// page, with no imports, carries as source), the files are written by shared/voice/wav.ts. MediaRecorder stays only for video
// and a recorded meeting (meeting/recorder.ts: hours of mixed sound, small).
// Owns: arming the gate, the app's worklet and the options. Never: encodes or sends audio (callers do, see lib/pcm.ts),
// never keeps the microphone open after close().

import { openCapture, microphoneConstraints as constraints } from '../../shared/voice/capture.ts';
import { PCM_TAP, PCM_TAP_MODULE } from './pcm-worklet.ts';
import { sendNative } from '../pwa/native-port.ts';
import { bridge } from './platform.ts';
import { noteMicrophone } from './spoken-from.ts';
import { iosStoreTextOnly } from './store-text-only.ts';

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
   *  as a call (VOICE_COMMUNICATION: the phone switches to call mode and dims other apps); dictation only needs the voice.
   *  'echo': without the echo cancellation only. */
  plain?: boolean | 'echo';
  /** For a call: the iPhone Store build gives the page the microphone only when a call asks for it (PageBridge.swift). */
  call?: boolean;
  /** The caller watches that blocks come (live-microphone.ts): do not wait for the audio graph to run. */
  watched?: boolean;
  /** The blocks do not hang on the loudspeaker (shared/voice/capture.ts): for a recording, which plays nothing. */
  sinkless?: boolean;
  /** More audio constraints, e.g. a chosen device (blocks/ui/recorder.ts). */
  constraints?: MediaTrackConstraints;
}

/**
 * How a recording made beside a running call opens the microphone (`plain`): it takes in the voice of that call too
 * (1.1.49, 23.12.2026: a take recorded in a call on the phone was silent). The echo canceller takes out
 * exactly that, as the device's own sound. On Android any of the three makes the WebView record as a call, so all stay off; a
 * PC keeps noise suppression and gain control, which a quiet laptop microphone needs. An iPhone's page has one microphone
 * for all its streams, so there the recording leaves it as the call has it.
 */
export function recordingPlain(nav: { userAgent: string; maxTouchPoints?: number } | undefined = typeof navigator === 'undefined' ? undefined : navigator): MicrophoneOptions['plain'] {
  const agent = nav?.userAgent ?? '';
  if (/iPhone|iPad|iPod|AutarkIOS/.test(agent) || (/Macintosh/.test(agent) && (nav?.maxTouchPoints ?? 0) > 1)) return false; // an iPad may call itself a Mac
  return /Android/.test(agent) ? true : 'echo';
}

/** Opens the microphone (armed first on the desktop). `onSamples` adds the processing graph; without it only the stream is opened. */
export async function openMicrophone(onSamples?: SampleListener, options: MicrophoneOptions = {}): Promise<Microphone> {
  // The iPhone Store build refuses every microphone that is not a call's, and WebKit then keeps that refusal for the page: a real call
  // that follows would get none. So the page does not ask at all.
  if (iosStoreTextOnly() && !options.call && !options.stream) throw new DOMException('The microphone is only for calls in this app.', 'NotAllowedError');
  const capture = await openCapture({
    ...(onSamples ? { onSamples } : {}),
    ...(options.sampleRate ? { sampleRate: options.sampleRate } : {}),
    ...(options.blockMs ? { blockMs: options.blockMs } : {}),
    ...(options.stream ? { stream: options.stream } : {}),
    ...(options.watched ? { watched: true } : {}),
    ...(options.sinkless ? { sinkless: true } : {}),
    mediaDevices: typeof navigator === 'undefined' ? undefined : navigator.mediaDevices,
    arm: () => {
      if (options.call && iosStoreTextOnly()) sendNative({ t: 'call.mic' });
      return bridge?.armMedia(['audio']);
    },
    constraints: constraints(options.plain, options.constraints as Record<string, unknown> | undefined),
    worklet: { module: PCM_TAP_MODULE, name: PCM_TAP },
  });
  noteMicrophone((capture.stream as MediaStream).getAudioTracks?.()[0]?.label);
  return { stream: capture.stream as MediaStream, close: () => capture.close() };
}
