// Owner 20.12.2026: a person's voice message – and every other recording a person's line carries (an attached sound
// file, a to-do's or an answer's recording, the float bar's takes, a call's sound: "the same voice system applies
// everywhere") – reaches an agent whose working model hears audio (models/hears.ts hearsInTurn: an API, local or CLI
// model such as GPT-6.3-Astra) as the recording itself, beside the text the fast transcription already stored (a voice
// message's body, media/dictation.ts meta.dictation; an attachment's transcript line, context/attachments.ts). Nothing is
// heard twice – also not a 20-minute message: its line shows only the recording's first and last words (heard-line.ts).
// The words are the floor, the sound the extra (2.1.84 review): each such recording carries the words its line leaves out
// (`words`, leftOutWords), and wherever its sound does not reach the model – a file not fetchable here, a
// recording an engine cannot send (too large, a format or a model it cannot pass) – the model reads those words instead
// (the item's `instead`, engines/shared.ts unheardText). A model that does not hear reads that text alone (the tagged
// re-hearing, voice/retake.ts, improves it). A resumed session that moves to a model without ears keeps the short line it
// already read; chat.read {seq} gives the whole text.
// Owns: which recordings of the new lines go along, and their input items. Never: transcribes or picks a model.

import type { Message } from '../../shared/model/chat.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { TurnInputItem } from '../engines/types.ts';
import { hearsInTurn } from '../decision/listener.ts';
import { headAndTail, WHOLE_CHARS } from '../tools/outputs.ts';
import { isRecording, type AttachmentTexts } from './attachments.ts';
import { heardWords } from './heard-line.ts';
import { neutralize, spokenWhole, type RenderContext } from './render.ts';

/** The most recordings one turn carries (the newest). */
export const MAX_VOICE_INPUTS = 4;

/** `spoken`: a voice message (its words are the line's text); else an attachment with its transcript in the line. */
export interface VoiceRecording {
  fileId: string; name: string; mime: string; seq: number; spoken?: boolean;
  /** Its number in the turn's lines ("[recording N, …]", render.ts heardBody). */ n?: number;
  /** 2.1.84: the words its line leaves out (leftOutWords), read wherever its sound does not go. */ words?: string;
}

const isAudio = (mime: string) => mime.toLowerCase().startsWith('audio/');

/**
 * 2.1.84: what a heard line of `message` leaves out, by recording (fileId → its words, neutralized, capped like a person's
 * new line): a take's plain text (heard-line.ts heardWords), an attached recording's transcript – a recording's `words`.
 */
export function leftOutWords(ctx: RenderContext, message: Message, texts: AttachmentTexts | undefined): Map<string, string> {
  const words = ctx.heard?.size ? heardWords(ctx.heard, message, spokenWhole(message)) : new Map<string, string>();
  for (const file of message.attachments) {
    if (!ctx.heard?.has(file.fileId) || words.has(file.fileId) || !isRecording(file.mime)) continue;
    const transcript = texts?.text(file)?.text?.trim();
    if (transcript) words.set(file.fileId, transcript);
  }
  return new Map([...words].filter(([, text]) => text).map(([fileId, text]) => [fileId, neutralize(text.length > WHOLE_CHARS
    ? headAndTail(text, (left) => `… [${left} chars of #${message.seq} left out here; chat.read {seq: ${message.seq}} stores all of it as a file and names that file] …`)
    : text)]));
}

/** The recordings of people's lines among `messages` – voice messages (meta.dictation) and attached sound files – oldest first, the newest `max`. */
export function voiceRecordings(messages: readonly Message[], max = MAX_VOICE_INPUTS): VoiceRecording[] {
  const found: VoiceRecording[] = [];
  for (const message of messages) {
    if (message.authorKind !== 'human' || message.kind === 'status') continue;
    const dictation = message.meta?.dictation as { fileId?: unknown; failed?: unknown } | undefined;
    const voice = dictation && typeof dictation.fileId === 'string' ? dictation.fileId : undefined;
    for (const file of message.attachments) {
      // a meeting's speaker tracks would take the places of its mix; the mix has all of them
      if (!isAudio(file.mime) || message.meta?.recording?.tracks?.includes(file.fileId)) continue;
      // a voice message whose fast hearing failed goes as a recording: the sound is all there is of its words
      const spoken = file.fileId === voice && !dictation?.failed;
      found.push({ fileId: file.fileId, name: file.name, mime: file.mime, seq: message.seq, ...(spoken ? { spoken } : {}) });
    }
  }
  return found.slice(-max);
}

/** What the agent reads beside a voice message's recording: 2.1.84 – line #seq shows only its first and last words. */
export const voiceNote = (seq: number, n?: number): string => n
  ? `(recording ${n}, #${seq}: the voice message itself – line #${seq} shows only its first and last words as the person sees them; what was said is this recording)`
  : `(#${seq} as recorded: the voice message itself; the text of line #${seq} is its fast transcript)`;
/** What the agent reads beside an attached recording. */
export const recordingNote = (seq: number, name: string, n?: number): string => n
  ? `(recording ${n}, #${seq}: ${name}, the recording itself)`
  : `(#${seq} as recorded: ${name}, the recording itself; its transcript stands with line #${seq})`;

/** 2.1.84: what a model reads of a recording whose line shows only its ends when its sound does not reach it – its words. */
export const unheardNote = (recording: Pick<VoiceRecording, 'seq' | 'name' | 'spoken' | 'n' | 'words'>): string | undefined => recording.words
  ? `(recording ${recording.n}, #${recording.seq}: ${recording.spoken ? `its sound did not come along – here is what was said, as the speech service heard it; line #${recording.seq} shows only its first and last words` : `${recording.name} – its sound did not come along; here is its transcript`})\n${recording.words}`
  : undefined;

/**
 * The recordings as audio inputs for a turn on `model` – none when it does not hear audio (the one check, hearsInTurn).
 * One not on this PC and not fetchable goes as its words (unheardNote) when its line shows only its ends, as a note when it
 * has none; one whose line holds its words is left out (they stand alone).
 */
export async function voiceInputs(services: Pick<RuntimeServices, 'files'>, recordings: readonly VoiceRecording[] | undefined, model: Parameters<typeof hearsInTurn>[0] | undefined): Promise<Array<Extract<TurnInputItem, { type: 'text' | 'audio' }>>> {
  if (!recordings?.length || !model || !hearsInTurn(model)) return [];
  const items: Array<Extract<TurnInputItem, { type: 'text' | 'audio' }>> = [];
  for (const recording of recordings) {
    const text = recording.spoken ? voiceNote(recording.seq, recording.n) : recordingNote(recording.seq, recording.name, recording.n);
    const instead = unheardNote(recording);
    try { items.push({ type: 'audio', path: await services.files.local(recording.fileId), name: recording.name, mime: recording.mime, text, ...(instead ? { instead } : {}) }); }
    catch {
      if (instead) items.push({ type: 'text', text: instead });
      else if (recording.n !== undefined) items.push({ type: 'text', text: `(recording ${recording.n}, #${recording.seq}: ${recording.name} could not be attached – its file is not on this PC and could not be fetched, and it has no words yet)` });
    }
  }
  return items;
}
