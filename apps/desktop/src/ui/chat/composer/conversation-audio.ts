// The microphone feed of a voice conversation (pwa-conversation.ts runs the loop in this page, on the desktop
// and the phone alike): the turn detector (ui/lib/turn-detect.ts) cuts utterances from the 16 kHz PCM; each one is a
// WAV with a PRE_ROLL_MS pre-roll in front (the first word is never cut), uploaded at once and handed to the sink in the
// order it was said, while the microphone's view is 'listening' or 'transcribing' (words said while the last line is
// still heard are the next line, KI-Runde 17.11.) and not right after a reply was spoken (echo guard: its tail may still
// reach the microphone). The sink also hears when each take's speech ended (`spoke`, for the call turn's log line,
// ui/chat/call/turn-meter.ts). Replies are read through the page's one speech output (device-speech.ts);
// while anything is heard (and its tail) the capture takes nothing. A reading that does not sound yet – the PC's voice is
// still making the line or its next sentence – leaves the microphone open: a person who talks then stops it before it is
// heard (3.1.96: those silent seconds ate the question said after the hello). Self barge-in (`bargeIn`): with the browser's
// echo cancellation on, a voice clearly above the reading's echo stops the reading and is taken at once
// (ui/lib/barge-in.ts); without it the echo guard stays as it was. 3.1.96: a take already running when a reading starts is
// the person talking (no echo starts a take) – it barges in the same way and is kept whole, never dropped. B-082: Silero VAD + Smart Turn (ui/lib/turn-models.ts, a
// lazy chunk) load while the conversation starts and replace the level detector between two lines; failing, it stays.
// Einfach-Runde 29.11.2026: one recording path (lib/microphone.ts → shared/voice/wav.ts), WAV only, silence checked once
// (the turn detector decides where a take begins and ends; it is no voice check of the uploads).
// Owns: the capture's microphone/take lifetime. Never: the conversation loop (shared/voice/conversation.ts),
// chat messages or reading aloud.

import type { VoiceSessionView } from '../../../shared/voice/conversation.ts';
import { uploadRef } from '../../lib/files.ts';
import { openCallMicrophone } from '../../lib/microphone.ts';
import type { Microphone, SampleListener } from '../../lib/microphone.ts';
import { PCM_RATE, Pcm16Encoder, rms } from '../../lib/pcm.ts';
import { pcm16Samples, pcm16Wav } from '../../../shared/voice/wav.ts';
import { createTurnDetector, type TurnModels } from '../../lib/turn-detect.ts';
import { BARGE_IN, BargeInDetector, echoCancelled } from '../../lib/barge-in.ts';
import { deviceSpeech, prepareLocalVoice } from './device-speech.ts';
import { callMuted } from '../call/mute.ts';

/** After a spoken reply its tail (room echo, a slow speaker) is not taken for the person. */
export const ECHO_TAIL_MS = 450;
/** Audio kept before the start edge, so the first word is whole. */
export const PRE_ROLL_MS = 300;
const bytesOf = (ms: number) => (ms * PCM_RATE * 2) / 1000;
const PRE_ROLL_BYTES = bytesOf(PRE_ROLL_MS);
/** A self barge-in fires only after the voice was held this long: its take reaches back that much further. */
const BARGE_PRE_ROLL_BYTES = bytesOf(PRE_ROLL_MS + BARGE_IN.holdMs);

/** Where captured speech goes: the page's conversation loop. */
export interface CaptureSink {
  /** One uploaded utterance. */
  utterance(micId: string, fileId: string): Promise<void>;
  /** A take's speech ended at `at` (its upload starts now). */
  spoke?(micId: string, at: number): void;
  /** Self barge-in: the person talks over this device's own reading; true when the reading stopped for it. */
  bargeIn?(micId: string): boolean;
}

export interface CaptureDeps {
  /** Null only when the device request confirmed there is no microphone. */
  openMicrophone(onSamples: SampleListener): Promise<Microphone | null>;
  upload(blob: Blob, name: string): Promise<{ id: string }>;
  now(): number;
  /** This device reads something aloud now (or just stopped): the microphone may hear it (echo guard). */
  speaking?(): boolean;
  /** B-082: the turn models (Silero VAD, Smart Turn); missing or failing -> the level detector decides. */
  turnModels?(): Promise<TurnModels>;
}

export const browserCapture: CaptureDeps = {
  // 85 ms blocks, as before PCM: the barge-in levels are tuned to them (a 32 ms block dips between syllables); the turn detector frames itself.
  openMicrophone: (onSamples) => openCallMicrophone(onSamples, { sampleRate: PCM_RATE, blockMs: 85 }),
  upload: (blob, name) => uploadRef(blob, name),
  now: () => Date.now(),
  speaking: () => deviceSpeech.speaking(ECHO_TAIL_MS),
  turnModels: () => import('../../lib/turn-models.ts').then((loaded) => loaded.loadTurnModels()),
};

const modelsLost = (error: unknown) => { console.warn('[workforce] turn models off, the level detector decides:', String(error)); };

/** One conversation's microphone: opened first, bound to the microphone's id by the first `follow`. */
export class ConversationCapture {
  private readonly sink: CaptureSink;
  private readonly onFailure: (error: unknown) => void;
  private readonly deps: CaptureDeps;
  private micId: string | null = null;
  private status: VoiceSessionView['status'] = 'starting';
  private mic: Microphone | null = null;
  private take: Uint8Array[] | null = null; // the running take's 16 kHz PCM16
  private preRoll: Uint8Array[] = [];
  private preBytes = 0;
  private encoder: Pcm16Encoder | null = null;
  private rate = 0;
  private detector = createTurnDetector();
  private models: TurnModels | null = null; // loaded, waiting for the gap between two lines
  private readonly barge = new BargeInDetector();
  private handing: Promise<void> = Promise.resolve(); // the takes go to the sink one after another, in the order said
  private closed = false;
  private quietUntil = 0;
  private aec = false; // the browser cancels this device's echo on the microphone
  private barged = false; // this take began by talking over the device's own reading

  constructor(sink: CaptureSink, onFailure: (error: unknown) => void, deps: CaptureDeps = browserCapture) {
    this.sink = sink;
    this.onFailure = onFailure;
    this.deps = deps;
  }

  get sessionId(): string | null { return this.micId; }
  get stream(): MediaStream | null { return this.mic?.stream ?? null; }

  /** Opens the microphone (blocks before the first `follow` are dropped). */
  async open(): Promise<void> {
    this.deps.turnModels?.().then((models) => { if (!this.closed) this.models = models; }, modelsLost);
    const mic = await this.deps.openMicrophone((samples, rate) => this.samples(samples, rate));
    if (!mic) return;
    if (this.closed) { mic.close(); return; } // stopped while the microphone opened
    this.mic = mic;
    this.aec = echoCancelled(mic.stream);
  }

  /** Follows the microphone's view; the first view binds the capture to its id. */
  follow(view: VoiceSessionView): void {
    if (this.closed) return;
    this.micId ??= view.id;
    if (view.id !== this.micId) return;
    if (this.status === 'speaking' && view.status !== 'speaking' && !this.barged) this.quietUntil = this.deps.now() + ECHO_TAIL_MS;
    if (view.status !== 'speaking') this.barge.stop();
    this.status = view.status;
  }

  close(): void {
    this.discard();
    this.closed = true;
    this.mic?.close();
    this.mic = null;
  }

  private samples(samples: Float32Array, rate: number): void {
    const micId = this.micId;
    if (this.closed || !micId) return;
    if (callMuted.peek()) { this.discard(); this.detector.reset(); return; } // B-085 mute: a block is silence, a take in progress goes
    if (!this.encoder || rate !== this.rate) { this.encoder = new Pcm16Encoder(rate, PCM_RATE, { lowPass: true }); this.rate = rate; }
    const pcm = this.encoder.push(samples);
    this.take?.push(pcm);
    this.keepPreRoll(pcm);
    const sounding = this.deps.speaking?.();
    const echo = sounding === true; // this device is heard aloud (any reader)
    const unheard = this.status === 'speaking' && sounding === false; // the reading is still being made: nothing sounds
    const now = this.deps.now();
    const level = rms(samples);
    if (this.take && (this.status === 'speaking' || echo)) {
      // 3.1.96 (Sara: the question said while the hello was answered was lost): the person was talking before the reading
      // began – their words win. The reading stops through the one barge-in path and the running take goes on whole.
      this.barged = true;
      if (this.status === 'speaking' && this.sink.bargeIn?.(micId)) { this.status = 'listening'; this.quietUntil = 0; }
    }
    if (unheard) this.barge.pause(); // the detector below hears only what sounds
    if (this.status === 'speaking' && !unheard && this.aec && this.sink.bargeIn && this.barge.feed(level, now) && this.sink.bargeIn(micId)) {
      this.barged = true; // talked over this device's own reading: take it now, no echo tail
      this.status = 'listening';
      this.quietUntil = 0;
      this.detector.reset();
      this.detector.begin(); // the take has begun
      this.record(BARGE_PRE_ROLL_BYTES);
      return;
    }
    const kept = this.take !== null && this.barged; // a take that talked over a reading runs to its end
    const open = this.status === 'listening' || this.status === 'transcribing' || unheard;
    if (!kept && (!open || now < this.quietUntil || (echo && !this.barged))) {
      this.discard(); // nothing is taken while the loop starts or is heard
      this.detector.reset();
      return;
    }
    if (this.models && !this.take && !this.detector.speaking) { this.detector = createTurnDetector({ models: this.models, onModelError: modelsLost }); this.models = null; }
    const edge = this.detector.feed(pcm16Samples(pcm));
    if (edge === 'start') this.record(); else if (edge === 'end') this.finish();
  }

  /** The block and the PCM before it that a take may start with, always kept. */
  private keepPreRoll(pcm: Uint8Array): void {
    while (this.preRoll.length && this.preBytes - this.preRoll[0].byteLength >= BARGE_PRE_ROLL_BYTES) this.preBytes -= this.preRoll.shift()!.byteLength;
    this.preRoll.push(pcm);
    this.preBytes += pcm.byteLength;
  }

  /** A take starts with the block that started it and at least `before` bytes ahead of it (the start edge comes a block late). */
  private record(before = PRE_ROLL_BYTES): void {
    if (!this.mic || this.take) return;
    let from = this.preRoll.length - 1;
    for (let bytes = 0; from > 0 && bytes < before;) bytes += this.preRoll[--from].byteLength;
    this.take = this.preRoll.slice(from);
  }

  private finish(): void {
    const take = this.take;
    this.take = null;
    this.barged = false;
    if (take) this.send(new Blob([pcm16Wav(take, PCM_RATE).buffer as ArrayBuffer], { type: 'audio/wav' }));
  }

  /** Drops a running take. */
  private discard(): void {
    this.take = null;
    this.barged = false;
  }

  /** Uploads the take at once; it reaches the sink after the takes before it. */
  private send(blob: Blob): void {
    const micId = this.micId;
    if (this.closed || !micId || !blob.size) return;
    this.sink.spoke?.(micId, this.deps.now());
    const upload = this.deps.upload(blob, 'Utterance.wav');
    upload.catch(() => undefined); // its failure is reported in its turn below
    this.handing = this.handing.then(async () => {
      try {
        const ref = await upload;
        if (!this.closed) await this.sink.utterance(micId, ref.id);
      } catch (error) {
        if (!this.closed) this.onFailure(error);
      }
    });
  }
}

// ------------------------------------------------------------------ speaking

/**
 * A phone plays audio only after it was started inside a tap: call this synchronously in the "Start conversation"
 * click. It opens the page's audio output for the PC's voice (device-speech.ts prepareLocalVoice) and, for Mobile
 * Safari, starts speechSynthesis with an empty utterance (nothing is heard).
 */
export function primeSpeech(): void {
  prepareLocalVoice();
  if (typeof speechSynthesis === 'undefined' || typeof SpeechSynthesisUtterance === 'undefined') return;
  try { speechSynthesis.speak(new SpeechSynthesisUtterance('')); } catch { /* reading aloud may still work */ }
}
