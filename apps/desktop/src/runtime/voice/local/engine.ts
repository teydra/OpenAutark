// B-047 D14: the local speech engine inside the runtime process – one resident recognizer per
// downloaded model (sherpa-onnx, addon.ts), loaded on first use (createAsync: off the event loop), each
// one's calls in turn (a queue per model; decoding runs on the addon's worker thread), unloaded after
// IDLE_MS without use (a timer per model, unref'd – nothing polls) and the memory handed back at once
// (the addon frees its models in GC finalizers, so an unload collects). Before a load the PC's free memory
// is read: idle models of other ids go first when it is short. B-058 G4: Windows' free memory
// (os.freemem) is what is available without paging, standby cache included – 105 MB "free" was measured
// on the 8 GB reference PC while it had GBs to give. Paging a model of up to SMALL_MODEL_MB in is
// acceptable, refusing a dictation is not: such models always load; only a larger one is refused, and only
// when free memory is far below its estimate (MIN_FREE_SHARE). The caller (voice/transcribe.ts) falls back
// after a refusal, a load error or a failed decode (every native failure is a user-safe 'unavailable'). Recordings are resampled to 16 kHz and cut by segments.ts (G5: takes up
// to 20 s whole with their silence trimmed, longer ones packed at their longest pauses; no words heard is
// '' then). Words, timestamps and token probabilities come back when the model gives them.
// Owns: residency, the memory gate, segmentation and result shaping. Never: downloads, reads settings or
// files of the app (service.ts and hear.ts do), sends audio anywhere.

import os from 'node:os';
import path from 'node:path';
import type { Logger } from '../../contracts.ts';
import type { HeardSegment, HeardWord } from '../../../shared/api/methods-app.ts';
import { SILERO_VAD, type LocalSpeechModel } from '../../../shared/model/local-speech-models.ts';
import { resample, type MonoAudio } from '../../../shared/voice/wav.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { idleStop, type IdleStop } from '../../../shared/flow/lazy.ts';
import { realTimers } from '../../flow/timers.ts';
import { recognizerConfig, sherpa, threadsFor, vadConfig, type SherpaAddon, type SherpaRecognizer, type SherpaResult, type SherpaVad } from './addon.ts';
import { packSpeech, padFor, piecesOf, quietCuts, RATE, WHOLE_SECONDS, type Piece, type Span } from './segments.ts';
import { isInstalled, modelDir } from './store.ts';
import { collectGarbage } from '../../system/gc.ts';

export const IDLE_MS = 5 * 60_000;
/** B-058 G4: models whose memory estimate is at most this always load (Windows pages them in). */
export const SMALL_MODEL_MB = 600;
/** A larger model is refused when less than this share of its memory estimate is free. */
export const MIN_FREE_SHARE = 0.25;
export { RATE };
const VOICES = 'ask the AI to download it';

export type { HeardSegment, HeardWord };
export interface LocalHeard { text: string; segments: HeardSegment[]; words: HeardWord[] }

export interface EngineDeps {
  dataDir: () => string;
  log: Logger;
  addon?: () => SherpaAddon;
  freeMemoryMb?: () => number;
  cpuCores?: () => number;
  idleMs?: number;
  /** Runs a garbage collection after an unload (default: V8's gc, exposed on first use). */
  collect?: () => void;
}

/**
 * `value` is cleared on unload: no closure (an idle timer, a settled queue) may keep the native model alive. `idle`: held
 * while a caller uses the model, unloaded IDLE_MS after the last one – the one idle block (shared/flow/lazy.ts).
 */
interface Resident { model: LocalSpeechModel; value: SherpaRecognizer | null; queue: Promise<unknown>; idle: IdleStop; language?: string }


/** Token texts → words: a token starting with '▁' or a space begins a word, others (pieces, punctuation) join it. */
export function wordsOf(result: SherpaResult, offset: number): HeardWord[] {
  const tokens = result.tokens ?? [];
  const times = result.timestamps ?? [];
  if (!tokens.length || times.length !== tokens.length) return [];
  const durations = result.durations ?? [];
  const logprobs = result.ys_log_probs ?? [];
  const words: HeardWord[] = [];
  let current: { text: string; start: number; end: number; low?: number } | undefined;
  const close = () => {
    const text = current?.text.trim();
    if (current && text) words.push({ text, start: current.start, end: current.end, ...(current.low !== undefined ? { confidence: Math.exp(current.low) } : {}) });
    current = undefined;
  };
  tokens.forEach((token, index) => {
    const start = offset + times[index];
    const end = start + (durations[index] > 0 ? durations[index] : 0.08);
    const opens = /^[▁ ]/.test(token);
    const piece = token.replace(/▁/g, ' ');
    if (opens || !current) { close(); current = { text: piece, start, end }; } else { current.text += piece; current.end = end; }
    const logprob = logprobs[index];
    if (typeof logprob === 'number' && Number.isFinite(logprob)) current!.low = Math.min(current!.low ?? 0, logprob);
  });
  close();
  return words;
}

/** A recognizer's text as written: single spaces, none before . and , (nor before ! ? ; : outside French typography). */
export function tidy(text: string, language: string): string {
  const spaced = text.replace(/\s+/g, ' ').trim().replace(/ +([.,])/g, '$1');
  return language === 'fr' ? spaced : spaced.replace(/ +([!?;:])/g, '$1');
}

export class LocalSpeechEngine {
  private readonly deps: EngineDeps;
  private readonly residents = new Map<string, Resident>();
  private readonly loading = new Map<string, Promise<Resident>>();

  constructor(deps: EngineDeps) { this.deps = deps; }

  /** The ids of the models in memory now. */
  resident(): string[] { return [...this.residents.keys()]; }

  /** Loads the addon (no model) – whether local speech can run on this PC at all; throws the user-safe reason. */
  check(): void { this.addon(); }

  /** Text, segments and words of a recording (`language`: one of the model's languages). */
  async transcribe(model: LocalSpeechModel, audio: MonoAudio, language: string, signal?: AbortSignal): Promise<LocalHeard> {
    const samples = audio.sampleRate === RATE ? audio.samples : resample(audio.samples, audio.sampleRate, RATE);
    if (model.purpose !== 'stt') throw new WorkforceError('bad_request', `${model.label} is no speech-to-text model.`);
    if (samples.length < RATE / 10) return { text: '', segments: [], words: [] };
    const parts = await this.utterances(samples, model);
    signal?.throwIfAborted();
    if (!parts.length) return { text: '', segments: [], words: [] };
    return this.use(model, async (resident) => {
      signal?.throwIfAborted(); // a queued room turn may have lost consent while the model loaded
      const recognizer = resident.value as SherpaRecognizer;
      const segments: HeardSegment[] = [];
      const words: HeardWord[] = [];
      try {
        if (model.kind === 'canary' && resident.language !== language) this.canaryLanguage(resident, language);
        for (const part of parts) {
          const stream = recognizer.createStream();
          stream.acceptWaveform({ samples: part.samples, sampleRate: RATE });
          const result = await recognizer.decodeAsync(stream);
          const text = tidy(result.text ?? '', language);
          if (!text) continue;
          const start = part.start / RATE;
          segments.push({ text, start, end: start + part.samples.length / RATE });
          words.push(...wordsOf(result, start));
        }
      } catch (error) {
        // Review fix (B-058): a native failure (onnxruntime out of memory, a broken model) is a model that could not
        // hear the take – user-safe and 'unavailable', so the caller falls back – never a raw internal error.
        if (error instanceof WorkforceError) throw error;
        if (!signal) this.deps.log.warn('local speech model failed to transcribe', { model: model.id, error: String(error) });
        throw new WorkforceError('unavailable', `${model.label} could not transcribe this recording. Try again, or download the model again (${VOICES}).`);
      }
      return { text: segments.map((segment) => segment.text).join(' ').replace(/\s+/g, ' ').trim(), segments, words };
    }, language);
  }

  /** Loads the model now (09.12.2026: a cold speech-to-text model held a call's first line ~8 s); it stays IDLE_MS like after any use. */
  async warm(model: LocalSpeechModel, language?: string): Promise<void> {
    await this.use(model, async () => undefined, language);
  }

  /** Drops every idle model now (the next use loads it again). */
  unloadIdle(): void {
    let dropped = false;
    for (const resident of [...this.residents.values()]) if (!resident.idle.busy) { this.drop(resident); dropped = true; }
    if (dropped) (this.deps.collect ?? collectGarbage)();
  }

  private addon(): SherpaAddon { return (this.deps.addon ?? sherpa)(); }

  /** Runs `job` with the model resident, one call per model at a time; the idle timer restarts after it. */
  private async use<T>(model: LocalSpeechModel, job: (resident: Resident) => Promise<T>, language?: string): Promise<T> {
    const resident = await this.load(model, language);
    const end = resident.idle.hold();
    const run = resident.queue.then(() => {
      if (!resident.value) throw new WorkforceError('unavailable', `${model.label} was unloaded. Try again.`);
      return job(resident);
    });
    resident.queue = run.catch(() => undefined);
    try { return await run; } finally {
      end(); // the last caller's end starts the idle wait
    }
  }
  /** IDLE_MS after its last caller the model leaves memory (not while one holds it, never one that was replaced). */
  private unloadWhenIdle(resident: Omit<Resident, 'idle'>): IdleStop {
    return idleStop({
      ms: this.deps.idleMs ?? IDLE_MS,
      timers: realTimers,
      stop: () => {
        const current = this.residents.get(resident.model.id);
        if (current !== resident || current.idle.busy) return;
        this.drop(current);
        (this.deps.collect ?? collectGarbage)();
        this.deps.log.info('local speech model unloaded (idle)', { model: resident.model.id });
      },
    });
  }

  private drop(resident: Resident): void {
    resident.idle.clear();
    resident.value = null;
    resident.queue = Promise.resolve();
    this.residents.delete(resident.model.id);
  }

  private load(model: LocalSpeechModel, language?: string): Promise<Resident> {
    const known = this.residents.get(model.id);
    if (known) return Promise.resolve(known);
    const running = this.loading.get(model.id);
    if (running) return running;
    const job = this.create(model, language).finally(() => this.loading.delete(model.id));
    this.loading.set(model.id, job);
    return job;
  }

  private async create(model: LocalSpeechModel, language?: string): Promise<Resident> {
    const dataDir = this.deps.dataDir();
    if (!isInstalled(dataDir, model)) throw new WorkforceError('unavailable', `${model.label} is not downloaded on this PC (${VOICES}).`);
    const addon = this.addon();
    this.makeRoom(model);
    const dir = modelDir(dataDir, model);
    const threads = threadsFor(this.deps.cpuCores?.() ?? os.availableParallelism?.() ?? os.cpus().length);
    const started = Date.now();
    let value: SherpaRecognizer;
    try {
      value = await addon.OfflineRecognizer.createAsync(recognizerConfig(model, dir, threads, language ?? model.languages[0] ?? 'en'));
    } catch (error) {
      this.deps.log.warn('local speech model failed to load', { model: model.id, error: String(error) });
      throw new WorkforceError('unavailable', `${model.label} could not be loaded. Download it again (${VOICES}).`);
    }
    const loaded = { model, value, queue: Promise.resolve() as Promise<unknown>, language };
    const resident: Resident = Object.assign(loaded, { idle: this.unloadWhenIdle(loaded) });
    this.residents.set(model.id, resident);
    this.deps.log.info('local speech model loaded', { model: model.id, ms: Date.now() - started, threads });
    return resident;
  }

  /** Unloads idle models of other ids when memory is short, then refuses a large model when it is still far too little (G4). */
  private makeRoom(model: LocalSpeechModel): void {
    const free = () => this.deps.freeMemoryMb?.() ?? Math.round(os.freemem() / 1_048_576);
    if (free() < model.ramMb) {
      let dropped = false;
      for (const other of [...this.residents.values()]) if (other.model.id !== model.id && !other.idle.busy) { this.drop(other); dropped = true; }
      if (dropped) (this.deps.collect ?? collectGarbage)();
    }
    if (model.ramMb <= SMALL_MODEL_MB) return;
    const left = free();
    if (left < model.ramMb * MIN_FREE_SHARE) {
      throw new WorkforceError('unavailable', `Not enough free memory for ${model.label}: it needs about ${model.ramMb} MB, ${left} MB are free. Close some programs or ask the AI for a smaller model.`, { details: { memory: true } });
    }
  }

  private canaryLanguage(resident: Resident, language: string): void {
    const recognizer = resident.value as SherpaRecognizer;
    const config = recognizer.config as { modelConfig?: { canary?: { srcLang?: string; tgtLang?: string } } };
    if (!config.modelConfig?.canary) return;
    config.modelConfig.canary.srcLang = language;
    config.modelConfig.canary.tgtLang = language;
    recognizer.setConfig(recognizer.config);
    resident.language = language;
  }

  /** The pieces of a 16 kHz recording (segments.ts): the VAD's speech packed into chunks, else quiet cuts of long takes. */
  private async utterances(samples: Float32Array, model: LocalSpeechModel): Promise<Piece[]> {
    const dataDir = this.deps.dataDir();
    if (!isInstalled(dataDir, SILERO_VAD)) return quietCuts(samples);
    let vad: SherpaVad;
    try {
      vad = new (this.addon().Vad)(vadConfig(path.join(modelDir(dataDir, SILERO_VAD), SILERO_VAD.files[0])), Math.ceil(samples.length / RATE) + 5);
    } catch (error) {
      this.deps.log.warn('silero vad failed to load', { error: String(error) });
      return quietCuts(samples);
    }
    const spans: Span[] = [];
    const take = () => { while (!vad.isEmpty()) { const front = vad.front(false); spans.push({ start: front.start, end: front.start + front.samples.length }); vad.pop(); } };
    const step = 512;
    try {
      for (let at = 0; at < samples.length; at += step) {
        vad.acceptWaveform(samples.subarray(at, Math.min(samples.length, at + step)));
        take();
        if (at % (step * 64) === 0) await new Promise<void>((resolve) => setImmediate(resolve)); // ~2 s of audio per slice: the loop stays responsive
      }
      vad.flush();
      take();
    } catch (error) {
      this.deps.log.warn('silero vad failed', { error: String(error) }); // review fix: the take is still heard, cut at its quiet moments
      return quietCuts(samples);
    }
    return piecesOf(samples, packSpeech(spans, samples.length, RATE, WHOLE_SECONDS, padFor(model.kind)));
  }
}
