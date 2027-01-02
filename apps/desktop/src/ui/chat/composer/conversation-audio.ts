// The microphone feed of a voice conversation (pwa-conversation.ts runs the loop, desktop and phone alike): the turn
// detector (ui/lib/turn-detect.ts; Silero VAD + Smart Turn from ui/lib/turn-models.ts once loaded) cuts utterances from
// the 16 kHz PCM; each is a WAV with a PRE_ROLL_MS pre-roll, uploaded at once and handed to the sink in order, while the
// view is 'listening' or 'transcribing' and not right after a reply was spoken (echo guard). The sink also hears when each
// take's speech ended (`spoke`). Replies are read through device-speech.ts; a reading that does not sound yet leaves the
// microphone open. Barge-in (`bargeIn`, ui/lib/barge-in.ts): with echo cancellation, a voice clearly above the echo – or a
// take already running when a reading starts – stops the reading and is kept whole. The microphone is the one chosen for calls
// on this device (call/audio-devices.ts), also when another is picked meanwhile: a running take goes on with it. One that does
// not open gives way to the default and is forgotten, as in call/chosen-microphone.ts. One recording path
// (lib/microphone.ts → shared/voice/wav.ts), WAV only.
// Owns: the capture's microphone/take lifetime. Never: the conversation loop (shared/voice/conversation.ts),
// chat messages or reading aloud.

import { effect } from '@preact/signals';
import type { VoiceSessionView } from '../../../shared/voice/conversation.ts';
import type { ChatTarget } from '../../lib/chat-target.ts';
import { uploadRef } from '../../lib/files.ts';
import { openMicrophone } from '../../lib/microphone.ts';
import type { Microphone, SampleListener } from '../../lib/microphone.ts';
import { PCM_RATE, Pcm16Encoder, rms } from '../../lib/pcm.ts';
import { pcm16Samples, pcm16Wav } from '../../../shared/voice/wav.ts';
import { createTurnDetector, type TurnModels } from '../../lib/turn-detect.ts';
import { BARGE_IN, BargeInDetector, echoCancelled } from '../../lib/barge-in.ts';
import { deviceSpeech } from './device-speech.ts';
import { choiceNow, chosenAudio, inputConstraints, rememberAudio } from '../call/audio-devices.ts';
import { CallMicrophone } from '../call/call-microphone.ts';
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
  /** One uploaded utterance, said to the conversation that listened when it was cut (`listening`). */
  utterance(micId: string, fileId: string, session?: string, ticket?: string): Promise<void>;
  roomTicket?(): string | undefined;
  /** The conversation that listens now: an upload can take longer than it does (7.1.6). */
  listening?(): string | undefined;
  /** A take's speech ended at `at` (its upload starts now). */
  spoke?(micId: string, at: number): void;
  /** Self barge-in: the person talks over this device's own reading; true when the reading stopped for it. */
  bargeIn?(micId: string): boolean;
}

export interface CaptureDeps {
  /** `constraints`: the chosen microphone; none: the default. */
  openMicrophone(onSamples: SampleListener, constraints?: MediaTrackConstraints): Promise<Microphone>;
  upload(blob: Blob, name: string, target?: ChatTarget & { beforeCall(): void }): Promise<{ id: string }>;
  now(): number;
  /** This device reads something aloud now (or just stopped): the microphone may hear it (echo guard). */
  speaking?(): boolean;
  /** B-082: the turn models (Silero VAD, Smart Turn); missing or failing -> the level detector decides. */
  turnModels?(): Promise<TurnModels>;
  /** The microphone is open for the people in the call only: no line is taken from it and nothing is uploaded. */
  peopleOnly?: true;
}

export const browserCapture: CaptureDeps = {
  // 85 ms blocks, as before PCM: the barge-in levels are tuned to them (a 32 ms block dips between syllables); the turn detector frames itself.
  openMicrophone: (onSamples, constraints) => openMicrophone(onSamples, { sampleRate: PCM_RATE, blockMs: 85, sinkless: true, watched: true, constraints }), // sinkless: as in call/realtime-call.ts
  upload: (blob, name, target) => uploadRef(blob, name, undefined, undefined, target),
  now: () => Date.now(),
  speaking: () => deviceSpeech.speaking(ECHO_TAIL_MS),
  turnModels: () => import('../../lib/turn-models.ts').then((loaded) => loaded.loadTurnModels()),
};

/** The iPhone Store build records nothing: there the conversation keeps a person in a meeting, and its people hear each other directly. */
export const peopleCapture: CaptureDeps = {
  ...browserCapture,
  openMicrophone: (onSamples, constraints) => openMicrophone(onSamples, { call: true, sampleRate: PCM_RATE, blockMs: 85, sinkless: true, watched: true, constraints }),
  turnModels: undefined,
  peopleOnly: true,
};

const modelsLost = (error: unknown) => { console.warn('[workforce] turn models off, the level detector decides:', String(error)); };

/** One conversation's microphone: opened first, bound to the microphone's id by the first `follow`. */
export class ConversationCapture {
  private readonly sink: CaptureSink;
  private readonly onFailure: (error: unknown, session?: string) => void;
  private readonly deps: CaptureDeps;
  private micId: string | null = null;
  private status: VoiceSessionView['status'] = 'starting';
  private mic: CallMicrophone | null = null;
  private used?: string; // the choice the last opening asked for
  private openings = 0;
  private opening = false; // until the latest opening is the microphone in use
  private unfollow?: () => void;
  private take: Uint8Array[] | null = null; // the running take's 16 kHz PCM16
  private preRoll: Uint8Array[] = [];
  private previousTicket?: string;
  private ticket?: string;
  private eligible = 0;
  private preBytes = 0;
  private encoder: Pcm16Encoder | null = null;
  private rate = 0;
  private detector = createTurnDetector();
  private models: TurnModels | null = null; // loaded, waiting for the gap between two lines
  private readonly barge = new BargeInDetector();
  private handing: Promise<void> = Promise.resolve(); // the takes go to the sink one after another, in the order said
  private onTheWay = 0; // takes said and not with the sink yet
  private closed = false;
  private quietUntil = 0;
  private aec = false; // the browser cancels this device's echo on the microphone
  private barged = false; // this take began by talking over the device's own reading

  constructor(sink: CaptureSink, onFailure: (error: unknown, session?: string) => void, deps: CaptureDeps = browserCapture) {
    this.sink = sink;
    this.onFailure = onFailure;
    this.deps = deps;
  }

  get sessionId(): string | null { return this.micId; }

  /** A line is said right now, or one said is on its way to the loop. */
  get busy(): boolean { return this.take !== null || this.onTheWay > 0; }

  /** Opens the microphone (blocks before the first `follow` are dropped). */
  async open(): Promise<void> {
    this.deps.turnModels?.().then((models) => { if (!this.closed) this.models = models; }, modelsLost);
    this.mic = new CallMicrophone((samples, rate) => this.samples(samples, rate), (onSamples) => this.openChosen(onSamples), { opened: (mic) => { this.opening = false; this.aec = echoCancelled(mic.stream); } });
    await this.mic.open();
    if (this.closed) return;
    this.unfollow = effect(() => { if (chosenAudio.value.input !== this.used) this.mic?.again(); });
  }

  private async openChosen(onSamples: SampleListener): Promise<Microphone> {
    const input = this.used = choiceNow().input;
    this.opening = true;
    this.ticket = this.previousTicket = undefined; // a take that began on another microphone stays out of the room's topics
    const mine = ++this.openings;
    if (!input) return this.deps.openMicrophone(onSamples);
    try { return await this.deps.openMicrophone(onSamples, inputConstraints(input)); } catch (error) {
      if (this.closed || mine !== this.openings) throw error; // another one is picked already
      const usual = await this.deps.openMicrophone(onSamples);
      if (this.closed || mine !== this.openings) return usual; // never in use: call-microphone.ts closes it
      this.used = undefined;
      if (choiceNow().input === input) rememberAudio({ input: undefined });
      return usual;
    }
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
    this.unfollow?.();
    this.mic?.close();
    this.mic = null;
  }

  private samples(samples: Float32Array, rate: number): void {
    const micId = this.micId;
    if (this.closed || !micId || this.deps.peopleOnly) return;
    if (callMuted.peek()) { this.discard(); this.detector.reset(); return; } // B-085 mute: a block is silence, a take in progress goes
    const fresh = !this.encoder;
    if (!this.encoder || rate !== this.rate) { this.encoder = new Pcm16Encoder(rate, PCM_RATE, { lowPass: true }); this.rate = rate; }
    const pcm = this.encoder.push(samples);
    // Require uninterrupted consent for the whole take, including pre-roll.
    // The encoder can carry a sample over, so skip the first block after a change.
    // Only the microphone the person chose counts: not one another window has picked away from, nor one still opening.
    const { input } = choiceNow(); // first: a pick it finds may open another microphone right here
    const ticket = input === this.used && !this.opening ? this.sink.roomTicket?.() : undefined;
    this.eligible = !ticket ? 0 : ticket === this.previousTicket ? this.eligible + 1 : Number(fresh);
    this.previousTicket = ticket;
    if (this.ticket !== ticket) this.ticket = undefined;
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
    this.ticket = this.take.length <= this.eligible ? this.previousTicket : undefined;
  }

  private finish(): void {
    const take = this.take;
    this.take = null;
    this.barged = false;
    if (take) this.send(new Blob([pcm16Wav(take, PCM_RATE).buffer as ArrayBuffer], { type: 'audio/wav' }), this.ticket);
  }

  /** Drops a running take. */
  private discard(): void {
    this.take = null;
    this.barged = false;
  }

  /** Uploads the take at once; it reaches the sink after the takes before it. */
  private send(blob: Blob, ticket?: string): void {
    const micId = this.micId;
    if (this.closed || !micId || !blob.size) return;
    this.sink.spoke?.(micId, this.deps.now());
    const session = this.sink.listening?.();
    const upload = this.deps.upload(blob, 'Utterance.wav');
    upload.catch(() => undefined); // its failure is reported in its turn below
    this.onTheWay++;
    this.handing = this.handing.then(async () => {
      try {
        const ref = await upload;
        if (!this.closed) {
          if (ticket && ticket === this.sink.roomTicket?.()) await this.sink.utterance(micId, ref.id, session, ticket);
          else await this.sink.utterance(micId, ref.id, session);
        }
      } catch (error) {
        if (!this.closed) this.onFailure(error, session);
      } finally { this.onTheWay--; }
    });
  }
}

// ------------------------------------------------------------------ speaking

/**
 * A phone plays audio only after it was started inside a tap: call this synchronously in the "Start conversation"
 * click. For Mobile Safari it starts speechSynthesis with an empty utterance (nothing is heard).
 */
export function primeSpeech(): void {
  if (typeof speechSynthesis === 'undefined' || typeof SpeechSynthesisUtterance === 'undefined') return;
  try { speechSynthesis.speak(new SpeechSynthesisUtterance('')); } catch { /* reading aloud may still work */ }
}
