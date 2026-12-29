// What a stopped dictation take gave and what the person is told about it (voice.ts stopDictation): its unheard pieces
// as audio chips, a recording where nothing can hear, and "Nothing heard" for a take that ended without words
// (08.12.2026: such a take just ended, so nobody could tell whether it had worked). One toast in the status line,
// gone by itself.
// 16.1.20 (24.12.2026): a take can end before that in two ways, and they are not the same (TakeEnd). The person cancelled it: what
// this device holds of it goes. Whoever recorded it left this page: all of it is held for them. Neither is told to whoever is here now.
// Owns: those outcomes and their toasts. Never: starts, stops or cancels a take on the person's behalf (dropRecording
// only discards one nothing can hear and the field cannot hold), or touches the draft.

import type { Attachment } from '../../../shared/model/chat.ts';
import type { TextMarks } from '../../../shared/voice/marks.ts';
import { dictation, dictationNote, type KeptPiece, type TakeFile } from '../../lib/dictation.ts';
import { toAttachment } from '../../lib/files.ts';
import { heldAttachment, heldKey, takeStore, type HeldTake } from '../../lib/take-store.ts';
import { pushToast } from '../../lib/toasts.ts';

/** How a stopped take ended before its outcome was handed over: the person gave it up (the ×), or its author is not at this page any more. */
export type TakeEnd = 'cancelled' | 'left';

/**
 * What a stopped take gave: its text (marks beside it), its unheard pieces as audio chips (`kept`, `error`: why), or
 * `failed` (a toast said why). `sound`: all of it as one file; `recording`: that file as a chip, for the voice message it goes out as.
 */
export interface DictationOutcome { text?: string; marks?: TextMarks; sound?: TakeFile; recording?: Attachment; kept?: Attachment[]; error?: string; failed?: boolean; lost?: number; /** Nothing here can hear: `kept` is the whole take, and a toast said so. */ unheard?: true; /** `failed` because its author left: the recording waits for them, and nobody was told. */ left?: true }

export interface StopDictationOptions {
  /** false: the field cannot take an attachment – unheard pieces come back in `kept` for a toast, not as chips. */
  attach?: boolean;
  /** The take goes out as a voice message: `recording` holds all of it, when every word was heard (`sound` otherwise). */
  voiceMessage?: boolean;
  /** 2.1.114: the caller keeps the take's sound (`sound`) although it takes no attachment: the Tasks line. */
  sound?: boolean;
}

/** The whole take as a chip held on this device for its author (the chat's outbox uploads it with the line); none when it cannot be held – then the words go alone. */
export async function recordingChip(sound: TakeFile, owner: string, author: string, chatRef?: string): Promise<Attachment | undefined> {
  return takeStore.hold(sound.blob, sound.name, owner, author, chatRef).then(heldAttachment, () => undefined);
}

/** A chip that goes nowhere: the piece this device held for its author is deleted. */
export function dropChip(chip: Attachment | undefined, author: string, chatRef?: string): void {
  const key = chip && heldKey(chip.fileId);
  if (key) void takeStore.drop(key, author, chatRef);
}

/**
 * The end of a take whose `answer` (dictation's finish or keep, or its error) came too late; `recording`: its chip, when it had one.
 * Author left: all of it is held for them – `recording` is that already. Cancelled: whatever is held of it is deleted.
 */
export async function endedEarly(how: TakeEnd, answer: unknown, author: string, recording?: Attachment, chatRef?: string): Promise<DictationOutcome> {
  if (how === 'left') {
    if (!recording && typeof answer === 'object' && answer) await dictation.leave(answer);
    return { failed: true, left: true };
  }
  for (const piece of (answer as { kept?: KeptPiece[] } | undefined)?.kept ?? []) if (piece.held) void takeStore.drop(piece.held.key, author, piece.held.chatRef);
  dropChip(recording, author, chatRef);
  return { failed: true };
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

/**
 * Nothing can transcribe here: the take becomes audio attachments, with the reason as a hint. `ended`: it ended early meanwhile
 * (endedEarly) – nothing is attached or said. `land` hands the outcome over in the same step as that check.
 */
export async function recordingOnly(ended: () => TakeEnd | undefined, author: string, land: (outcome: DictationOutcome) => DictationOutcome): Promise<DictationOutcome> {
  const hint = dictationNote();
  const answer = await dictation.keep();
  const how = ended();
  if (how) return endedEarly(how, answer, author);
  const { lost } = answer;
  const kept = answer.kept.map(keptAttachment);
  if (lost) sayLost(); else if (!kept.length) sayNothingHeard();
  if (!kept.length) return land(lost ? { lost } : {});
  pushToast({ title: 'Dictation attached as a recording', ...(hint ? { body: hint } : {}) }, 10_000);
  return land({ kept, unheard: true, ...(lost ? { lost } : {}) });
}

/** Nothing can transcribe here and the field cannot attach: the take is dropped, with the reason as a hint. */
export function dropRecording(): DictationOutcome {
  const hint = dictationNote();
  dictation.cancel();
  pushToast({ title: 'Dictation not transcribed', ...(hint ? { body: hint } : {}), tone: 'error' }, 10_000);
  return { failed: true };
}
