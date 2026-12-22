// What a stopped dictation take gave and what the person is told about it (voice.ts stopDictation): its unheard pieces
// as audio chips, a recording where nothing can hear, and "Nothing heard" for a take that ended without words
// (08.12.2026: such a take just ended, so nobody could tell whether it had worked). One toast in the status line,
// gone by itself.
// Owns: those outcomes and their toasts. Never: starts, stops or cancels a take on the person's behalf (dropRecording
// only discards one nothing can hear and the field cannot hold), or touches the draft.

import type { Attachment } from '../../../shared/model/chat.ts';
import type { TextMarks } from '../../../shared/voice/marks.ts';
import { dictation, dictationNote, type KeptPiece, type TakeFile } from '../../lib/dictation.ts';
import { toAttachment } from '../../lib/files.ts';
import { heldAttachment, heldKey, takeStore, type HeldTake } from '../../lib/take-store.ts';
import { pushToast } from '../../lib/toasts.ts';

/**
 * What a stopped take gave: its text (marks beside it), its unheard pieces as audio chips (`kept`, `error`: why), or
 * `failed` (a toast said why). `sound`: all of it as one file; `recording`: that file as a chip, for the voice message it goes out as.
 */
export interface DictationOutcome { text?: string; marks?: TextMarks; sound?: TakeFile; recording?: Attachment; kept?: Attachment[]; error?: string; failed?: boolean; lost?: number; /** Nothing here can hear: `kept` is the whole take, and a toast said so. */ unheard?: true }

/** The whole take as a chip held on this device (the chat's outbox uploads it with the line); none when it cannot be held – then the words go alone. */
export async function recordingChip(sound: TakeFile, owner: string): Promise<Attachment | undefined> {
  return takeStore.hold(sound.blob, sound.name, owner).then(heldAttachment, () => undefined);
}

/** A chip that goes nowhere: the piece this device held for it is deleted. */
export function dropChip(chip: Attachment | undefined): void {
  const key = chip && heldKey(chip.fileId);
  if (key) void takeStore.drop(key);
}

/** The take ended without words and without a recording to keep. */
export function sayNothingHeard(): void {
  pushToast({ title: 'Nothing heard' }, 4000);
}

/** Voiced audio could be neither uploaded nor held on this device (`DictationOutcome.lost`): not silence – Send waits for the person. */
function sayLost(): void {
  pushToast({ title: 'Part of the recording was lost', body: 'It could be neither uploaded nor stored on this device. Check the draft before sending.', tone: 'error' }, 10_000);
}

const keptAttachment = (piece: KeptPiece): Attachment => (piece.ref ? toAttachment(piece.ref) : heldAttachment(piece.held as HeldTake));

/** The unheard pieces as chips (a toast says why); a field without chips gets them back to offer "Transcribe again". `lost`: pieces nothing could keep. */
export function keptOutcome(base: DictationOutcome, pieces: KeptPiece[], attach: boolean, lost = 0): DictationOutcome {
  if (lost) sayLost();
  const outcome = lost ? { ...base, lost } : base;
  if (!pieces.length) return outcome;
  const error = pieces.find((piece) => piece.error)?.error;
  const title = outcome.text ? 'Part of the dictation was not transcribed' : 'Dictation not transcribed';
  if (attach) pushToast({ title, body: `${error ? `${error} ` : ''}The recording was attached instead.`, tone: 'error' }, 10_000);
  return { ...outcome, kept: pieces.map(keptAttachment), ...(error ? { error } : {}) };
}

/** Nothing can transcribe here: the take becomes audio attachments, with the reason as a hint. `cancelled`: the person cancelled meanwhile – nothing is attached or said, and held pieces are dropped. */
export async function recordingOnly(cancelled: () => boolean): Promise<DictationOutcome> {
  const hint = dictationNote();
  const { kept: pieces, lost } = await dictation.keep();
  if (cancelled()) {
    for (const piece of pieces) if (piece.held) void takeStore.drop(piece.held.key);
    return { failed: true };
  }
  const kept = pieces.map(keptAttachment);
  if (lost) sayLost(); else if (!kept.length) sayNothingHeard();
  if (!kept.length) return lost ? { lost } : {};
  pushToast({ title: 'Dictation attached as a recording', ...(hint ? { body: hint } : {}) }, 10_000);
  return { kept, unheard: true, ...(lost ? { lost } : {}) };
}

/** Nothing can transcribe here and the field cannot attach: the take is dropped, with the reason as a hint. */
export function dropRecording(): DictationOutcome {
  const hint = dictationNote();
  dictation.cancel();
  pushToast({ title: 'Dictation not transcribed', ...(hint ? { body: hint } : {}), tone: 'error' }, 10_000);
  return { failed: true };
}
