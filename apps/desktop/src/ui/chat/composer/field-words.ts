// The fields outside the composer (tasks/use-dictation.ts): per field key, the words on their way – a Stop's take or a toast's
// "Transcribe again" (voice.ts offerRetry). They go to the field when they come, unless an Add took them first (review
// of feedback FCMWNZ0H, 20.11.2026: Add while the words are heard waits for them, and the field does not get them twice).
// A field whose line outlives it (the Tasks line, tasks/line-sync.ts) says here where its unheard recordings go (keepTakes).
// Owns: that hand-over. Never: hears anything itself (voice.ts).

import type { Attachment } from '../../../shared/model/chat.ts';
import type { TakeFile } from '../../lib/dictation.ts';

/** A line that keeps its field's recordings (uploaded ones) and takes late words, also while no field shows it. */
export interface FieldKeep {
  add(recording: Attachment): void;
  /** Its words are there: the recording is no longer needed. */
  drop(fileId: string): void;
  say(words: string): void;
  /** 2.1.114: a take that was heard: `words` come into the line now, its sound is the line's (tasks/line-takes.ts). */
  take(sound: TakeFile, words: string, notes?: string[]): void;
}

const keeps = new Map<string, FieldKeep>();
export function keepTakes(key: string, line: FieldKeep): void { keeps.set(key, line); }
export const keepOf = (key: string | undefined): FieldKeep | undefined => (key === undefined ? undefined : keeps.get(key));

const fieldWords = new Map<string, { words: Promise<string>; taken: boolean }>();

/** The field `key` waits for `words`: they go to `onText` when they come, unless an Add took them first (takeFieldWords). */
export async function fieldTake(key: string, words: Promise<string>, onText: (text: string) => void): Promise<void> {
  const take = { words, taken: false };
  fieldWords.set(key, take);
  const said = await words;
  if (fieldWords.get(key) === take) fieldWords.delete(key);
  if (said && !take.taken) onText(said);
}

/** An Add in field `key`: the words still on their way ('' when none) – from now on the Add's, not the field's. */
export function takeFieldWords(key: string): Promise<string> {
  const take = fieldWords.get(key);
  if (!take) return Promise.resolve('');
  take.taken = true;
  return take.words;
}
