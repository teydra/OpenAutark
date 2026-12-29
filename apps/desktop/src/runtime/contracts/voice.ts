// Runtime service contract: speech to text (addition MM1) – one service for the person's
// dictation and for agents hearing recordings (chat attachments, media.transcribe).
// Re-exported by ../contracts.ts (import from there). Implemented by voice/transcribe.ts.
// Owns: interface shapes only. Keep methods few and meaningful; add, never silently change.

import type { LocalSpeechModels } from '../../shared/model/local-speech-models.ts';
import type { HearOptions, Hearing } from '../voice/hear-file.ts';

/** 'ready' = a speech-to-text model and account are connected; 'off' = turned off in Settings; 'missing' = none connected. */
export type SpeechToTextState = 'ready' | 'off' | 'missing';

export interface SpeechToText {
  /** Whether a transcription could run now: Settings and connected accounts here, or another PC of the person that is online (no request). */
  state(): SpeechToTextState;
  /** The same for this PC's own ways alone: what it tells the person's other PCs (voice/linked-hearing.ts). */
  ownState?(): SpeechToTextState;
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
  /**
   * 7.1.15: hears a recording for another PC of the same person, with this PC's own ways only; the text keeps its unsure
   * places inline. Rejects with not_found when nothing here hears.
   */
  hearAlone?(fileId: string, options: HearOptions): Promise<Hearing>;
  /** B-047 D14 (voice/local/service.ts): this PC's local speech models and whether the engine runs here. */
  localModels(): LocalSpeechModels;
  /** One short WAV read by this PC's own speech model (the "Hey Autark" listener), never a service. */
  hearLocal(bytes: Uint8Array): Promise<string>;
  /** A consenting room speaker's short WAV: included transcription only, never a stored file. */
  canHearRoom?(): boolean;
  hearRoom?(bytes: Uint8Array, signal: AbortSignal): Promise<string>;
  /** 09.12.2026: a call starts here – the local speech-to-text model loads now when it hears first, so the first line does not wait for it. Never throws. */
  warm?(): void;
  /** B-047 D14: downloads a local speech model and chooses it unless `choose` says no (progress: bus 'voice.pull'). */
  pullLocal(id: string, options?: { choose?: () => boolean }): Promise<{ ok: true }>;
}
