// RPC contract part: the app's look (<data>/theme.css, runtime/root/theme.ts), voice
// transcription. Handlers: runtime/rpc/handlers/app.ts.
// Merged into Methods by module augmentation (split from methods.ts by area, 23.10.).
// Owns: these method shapes. Never: behaviour.

import type { LocalSpeechModels, LocalSpeechPull } from '../model/local-speech-models.ts';

declare module '../api/methods.ts' {
  interface Methods {
    // ----------------------------------------------------------------- the app's look
    /** The CSS of <data>/theme.css ('' = none); open to every device – phones look the same. */
    'theme.get': { params: void; result: ThemeCss };


    // ----------------------------------------------------------------- voice
    /**
     * Transcribes an uploaded recording (keys stay in the runtime); a local model also gives segment and word times.
     * `text` is the words alone (what a model notes beside them comes with voice.best). `before` (≤ 2000 chars):
     * text heard earlier in the same take, as context. `live`: a spoken conversation line – heard fast.
     * F27 (16.11.2026): `by` – who heard it; `planMissed` – the ChatGPT plan's dictation was asked first and gave no text,
     * so `by` heard it instead. `fallback`: this PC's small model wrote a dictation because no better way could – nobody
     * chose it, the person is told once. `small`: the small local model heard it and nobody chose it, whether or not a better
     * way is there: Moonwalk says so and offers the choice (all four absent from older PCs).
     */
    'voice.transcribe': { params: { fileId: string; language?: string; chatId?: string; before?: string; voicedWindow?: true; live?: true; roomTicket?: string }; result: { text: string; segments?: HeardSegment[]; words?: HeardWord[]; by?: HeardBy; planMissed?: true; fallback?: true; small?: true } };
    /** The PC's "Hey Autark" (main/float-hey.ts): one short WAV (base64) read by the local model only; nothing is stored. */
    'voice.hearWake': { params: { wav: string }; result: { text: string } };
    /** B-047 D14: this PC's local speech models (fitted to its memory and cores) and whether the local engine runs here. */
    'voice.localModels': { params: void; result: LocalSpeechModels };
    /** B-047 D14, owner: downloads a local speech model (sha256-checked) and chooses it; progress arrives as `voice.pull`. */
    'voice.pullLocal': { params: { id: string }; result: { ok: true } };
  }
}

declare module '../api/events.ts' {
  interface EventMap {
    /** theme.css changed on disk (topic 'system'; every device applies it). */
    'theme.updated': ThemeCss;
    /** B-047 D14: a voice.pullLocal download moved on (topic 'system', owner only). */
    'voice.pull': LocalSpeechPull;
  }
}

/** The app's look: the text of <data>/theme.css. */
export interface ThemeCss { css: string }
/** Who heard a take (runtime/voice/transcribe.ts): the ChatGPT plan's dictation, this PC's speech model, a transcription service, a listening model, another PC of the person. */
export type HeardBy = 'plan' | 'local' | 'service' | 'listener' | 'linked';
/** A recognized stretch of a take (seconds from its start). */
export interface HeardSegment { text: string; start: number; end: number }
/** A recognized word with its time and – when the model gives token probabilities – the probability of its weakest token. */
export interface HeardWord { text: string; start: number; end: number; confidence?: number }
