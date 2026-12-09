// Runtime service contract: speech to text (addition MM1) – one service for the person's
// dictation and for agents hearing recordings (chat attachments, media.transcribe).
// Re-exported by ../contracts.ts (import from there). Implemented by voice/transcribe.ts.
// Owns: interface shapes only. Keep methods few and meaningful; add, never silently change.

import type { LocalSpeechModels, SpokenAudio } from '../../shared/model/local-speech-models.ts';
import type { HearOptions, Hearing } from '../voice/hear-file.ts';

/** 'ready' = a speech-to-text model and account are connected; 'off' = turned off in Settings; 'missing' = none connected. */
export type SpeechToTextState = 'ready' | 'off' | 'missing';

export interface SpeechToText {
  /** Whether a transcription could run now (Settings and connected accounts only, no network). */
  state(): SpeechToTextState;
  /**
   * Dictation: one transcription of a stored recording, nothing cached; text '' when no words were
   * heard (the service's blank text). An answer without a text string rejects like any failure.
   */
  transcribe(input: { fileId: string; language?: string; chatId?: string }): Promise<{ text: string; confidence?: number }>;
  /**
   * The one job "hear this file" (Einfach-Runde 29.11.2026; voice/hear-file.ts): the text stored with the file when
   * there is one, else one hearing on the one chain of ways (the same for every caller; files for agents one at a
   * time), secret-redacted and stored in the file's text column. purpose 'dictation': text for the person's field (the
   * unsure places as `marks`, '' when no words were heard); 'file': plain text for an agent (rejects when nothing was
   * said). Rejects with a user-safe WorkforceError that says what is missing (not set up, too large, provider failure).
   */
  hearFile(fileId: string, options: HearOptions): Promise<Hearing>;
  /** B-047 D14 (voice/local/service.ts): this PC's local speech models and whether the engine runs here. */
  localModels(): LocalSpeechModels;
  /** 09.12.2026: a call starts here – the local speech-to-text model loads now when it hears first, so the first line does not wait for it. Never throws. */
  warm?(): void;
  /** B-047 D14: downloads a local speech model and chooses it unless `choose` says no (progress: bus 'voice.pull'). */
  pullLocal(id: string, options?: { choose?: () => boolean }): Promise<{ ok: true }>;
  /** B-047 D14: one line spoken by the chosen local voice. B-058: `signal` – the caller gave up (stop, deadline); no further sentence is spoken. */
  speak(input: { text: string; voice?: string; language?: string; signal?: AbortSignal }): Promise<SpokenAudio>;
}
