// Dictation into the Tasks page's input line through the app's one microphone path (chat/composer/voice.ts over
// lib/dictation.ts – the same path the chat composer uses). Offered only where it gives text (lib/dictation.ts dictationNote is empty); the words are
// appended to the field. B-082: a take (or a piece of it) that was not heard is kept: a lasting toast offers "Transcribe
// again", whose words are appended, too – an Add while they are heard waits for them (chat/composer/field-words.ts). The Tasks
// line keeps it besides as a chip (keepOf), so it survives a restart and goes with the task – and the sound of a take that was
// heard, for the hearing model's better words and for whoever works on the task (2.1.114, line-takes.ts). A field that goes away
// mid-dictation ends it into that line; one without a line of its own (the feedback form) cancels it. While a take
// starts, records or is transcribed, `cancel` is the line's + turned × (LineExtras.tsx LinePlus). Adding while a take
// records or is transcribed takes its words with it (settle – feedback FCMWNZ0H 20.11.2026, the composer's Send alike).
// Owns: the hook, and stopping a field's take (the feedback form's volume keys end theirs with it, too). Never: picks the dictation path or touches the microphone itself.

import { useLayoutEffect } from 'preact/hooks';
import { dictationNote } from '../lib/dictation.ts';
import { cancelDictation, cancelTranscribing, dictating, dictationStarting, offerRetry, retryField, startDictation, stopDictation, takeCancel, transcribing, uploadedChip } from '../chat/composer/voice.ts';
import { fieldTake, keepOf, takeFieldWords } from '../chat/composer/field-words.ts';
import { heldKey } from '../lib/take-store.ts';
import { dropHearAsk } from '../settings/hear-choice.ts';
import type { Attachment } from '../../shared/model/chat.ts';
import { notesOf } from '../../shared/voice/heard.ts';
import type { TakeCancel } from '../chat/composer/voice.ts';

export interface FieldDictation {
  /** Dictation can give text here. */
  available: boolean;
  /** This field is dictating. */
  active: boolean;
  /** The microphone is opening for this field. */
  starting: boolean;
  /** Its take is being transcribed. */
  transcribing: boolean;
  /** Starts, or stops and appends what was said. */
  toggle: () => Promise<void>;
  /** Stops a running take or waits for the one being transcribed: its words ('' when none) – then they are the caller's. */
  settle: () => Promise<string>;
  /** While a take starts, records or is transcribed: the field's × (discards it, or drops its late words – the field keeps what it has). */
  cancel: TakeCancel | undefined;
  /** Hears a kept recording once more: its words are appended and it leaves the line (absent while a take runs or where nothing can hear). */
  again?: (recording: Attachment) => void;
}

/** Stops `key`'s running take: its words ('' when none). A piece that was not heard is offered again, its words go to `append`. */
export async function stopFieldTake(key: string, append: (said: string) => void): Promise<string> {
  if (dictating.peek() !== key) return '';
  const line = keepOf(key);
  const outcome = await stopDictation({ attach: false, sound: line !== undefined });
  for (const piece of outcome.kept ?? []) {
    const kept = line ? uploadedChip(piece) : piece;
    if (line && !heldKey(kept.fileId)) line.add(kept); // one still held joins the line once it is uploaded (voice.ts flushHeld)
    if (!outcome.unheard) offerRetry(kept, append, outcome.error, key);
  }
  if (outcome.sound && outcome.text) line?.take(outcome.sound, outcome.text);
  return outcome.text ?? '';
}

export function useFieldDictation(key: string, append: (said: string) => void): FieldDictation {
  const active = dictating.value === key;
  useLayoutEffect(() => () => {
    dropHearAsk(key);
    if (keepOf(key)) { // its line stays: what was said still goes there
      if (dictating.peek() === key) void fieldTake(key, stopFieldTake(key, append), append);
      else if (dictationStarting.peek() === key) void cancelDictation();
      return;
    }
    if (dictationStarting.peek() === key || dictating.peek() === key) void cancelDictation();
    if (transcribing.peek().has(key)) cancelTranscribing(key); // its words would have no field to go to
  }, [key]);
  const stop = () => stopFieldTake(key, append);
  return {
    available: !dictationNote(),
    active,
    starting: dictationStarting.value === key,
    transcribing: transcribing.value.has(key),
    toggle: async () => {
      if (dictating.peek() !== key) { await startDictation(key, undefined, { attach: false, onLost: () => void fieldTake(key, stop(), append) }); return; }
      await fieldTake(key, stop(), append);
    },
    settle: () => (dictating.peek() === key ? stop() : takeFieldWords(key)), // a Stop's take or a toast's retry still on its way
    cancel: takeCancel(key),
    ...(dictationNote() || takeCancel(key) ? {} : { again: (recording: Attachment) => retryField(recording, append, key) }),
  };
}
