// Owner 20.12.2026: a person's voice message – and every other recording a person's line carries (an attached sound
// file, a to-do's or an answer's recording, the float bar's takes, a call's sound: "the same voice system applies
// everywhere") – reaches an agent whose working model hears audio (decision/listener.ts hearsInTurn: an API, local or CLI
// model such as GPT-6.3-Astra) as the recording itself, beside the text the fast transcription already stored (a voice
// message's body, media/dictation.ts meta.dictation; an attachment's transcript line, context/attachments.ts). Nothing is
// heard twice – also not a 20-minute message – and a later model without ears, or the context after a compaction, still
// has the words. A model that does not hear reads that text alone (the tagged re-hearing, voice/retake.ts, improves it).
// Owns: which recordings of the new lines go along, and their input items. Never: transcribes or picks a model.

import type { Message } from '../../shared/model/chat.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { TurnInputItem } from '../engines/types.ts';
import { hearsInTurn } from '../decision/listener.ts';

/** The most recordings one turn carries (the newest). */
export const MAX_VOICE_INPUTS = 4;

/** `spoken`: a voice message (its words are the line's text); else an attachment with its transcript in the line. */
export interface VoiceRecording { fileId: string; name: string; mime: string; seq: number; spoken?: boolean; /** Its number in the turn's lines ("[recording N, …]", render.ts heardBody). */ n?: number }

const isAudio = (mime: string) => mime.toLowerCase().startsWith('audio/');

/** The recordings of people's lines among `messages` – voice messages (meta.dictation) and attached sound files – oldest first, the newest `max`. */
export function voiceRecordings(messages: readonly Message[], max = MAX_VOICE_INPUTS): VoiceRecording[] {
  const found: VoiceRecording[] = [];
  for (const message of messages) {
    if (message.authorKind !== 'human' || message.kind === 'status') continue;
    const dictation = message.meta?.dictation as { fileId?: unknown; failed?: unknown } | undefined;
    const voice = dictation && typeof dictation.fileId === 'string' ? dictation.fileId : undefined;
    for (const file of message.attachments) {
      if (!isAudio(file.mime)) continue;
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

/**
 * The recordings as audio inputs for a turn on `model` – none when it does not hear audio (the one check, hearsInTurn);
 * one not on this PC and not fetchable is left out (its text stands alone).
 */
export async function voiceInputs(services: Pick<RuntimeServices, 'files'>, recordings: readonly VoiceRecording[] | undefined, model: Parameters<typeof hearsInTurn>[0] | undefined): Promise<Array<Extract<TurnInputItem, { type: 'audio' }>>> {
  if (!recordings?.length || !model || !hearsInTurn(model)) return [];
  const items: Array<Extract<TurnInputItem, { type: 'audio' }>> = [];
  for (const recording of recordings) {
    const text = recording.spoken ? voiceNote(recording.seq, recording.n) : recordingNote(recording.seq, recording.name, recording.n);
    try { items.push({ type: 'audio', path: await services.files.local(recording.fileId), name: recording.name, mime: recording.mime, text }); }
    catch { /* the words are in the line */ }
  }
  return items;
}
