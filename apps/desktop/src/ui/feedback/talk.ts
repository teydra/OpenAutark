// The feedback cell's hold-to-talk on the app's one dictation (Einfach-Runde 29.11.2026: the feedback mics no longer have a
// dictation of their own). The form's mic is lib/field/MicCell.tsx over tasks/use-dictation.ts useFieldDictation(FEEDBACK_MIC, …);
// holding the cell (FeedbackButton.tsx, press.ts) drives the same microphone path by the same key – chat/composer/voice.ts
// startDictation / stopDictation({ attach: false }) over lib/dictation.ts (recorded, transcribed by the runtime's voice.transcribe,
// the words land in the text field through the draft: appendDraftText, which marks the draft as dictated). A take with pieces
// not heard comes back as a toast with "Transcribe again" (voice.ts offerRetry), never as a recording in the report.
// Owns: the cell's three steps (begin, end, drop) over that path. Never: the microphone itself, the transcription or the draft's text.

import { dictationNote } from '../lib/dictation.ts';
import { cancelDictation, cancelTranscribing, dictating, dictationStarting, offerRetry, startDictation, stopDictation, transcribing } from '../chat/composer/voice.ts';
import { fieldTake } from '../chat/composer/field-words.ts';
import { appendDraftText } from './draft.ts';

/** The one key of the feedback text field in the app's dictation (the form's mic and the cell's talk share it). */
export const FEEDBACK_MIC = 'feedback';

/** Dictation can give text here (reactive, like the Tasks page's mic). */
export function talkAvailable(): boolean {
  return !dictationNote();
}

/** The hold began: the microphone opens for the feedback field. */
export function beginTalk(): void {
  void startDictation(FEEDBACK_MIC, undefined, { attach: false, onLost: () => void fieldTake(FEEDBACK_MIC, words(), appendDraftText) });
}

/** The take's words ('' when none); a piece not heard is offered again in the status line. */
async function words(): Promise<string> {
  if (dictating.peek() !== FEEDBACK_MIC) return '';
  const outcome = await stopDictation({ attach: false }); // a report never carries a recording
  for (const kept of outcome.kept ?? []) offerRetry(kept, appendDraftText, outcome.error, FEEDBACK_MIC);
  return outcome.text ?? '';
}

/** The hold ended: the take stops and its words go into the text field (a release while the microphone still opens hears nothing). */
export async function endTalk(): Promise<void> {
  if (dictationStarting.peek() === FEEDBACK_MIC) return cancelDictation();
  if (dictating.peek() === FEEDBACK_MIC) await fieldTake(FEEDBACK_MIC, words(), appendDraftText);
}

/** The hold was cancelled (Escape, the press ended elsewhere): the take is dropped, its words never reach the field. */
export async function dropTalk(): Promise<void> {
  if (dictationStarting.peek() === FEEDBACK_MIC || dictating.peek() === FEEDBACK_MIC) await cancelDictation();
  if (transcribing.peek().has(FEEDBACK_MIC)) cancelTranscribing(FEEDBACK_MIC);
}

/** The cell's take records now (its waveform pill is live). */
export const talking = (): boolean => dictating.value === FEEDBACK_MIC;

/** The microphone is opening for the field. */
export const talkStarting = (): boolean => dictationStarting.value === FEEDBACK_MIC;
