// The quiet chat line for a finished meeting, including copies of the sound and the transcript.
// Owns: preparing the files and recognising the receipt. Never: chooses the chat or sends.
import { copyFile, rm } from 'node:fs/promises';
import path from 'node:path';
import type { Attachment } from '../../shared/model/chat.ts';
import { messageIdFor } from '../chat/message-repo.ts';
import type { RuntimeServices } from '../contracts.ts';
import { toAttachment } from '../media/outputs.ts';
import { storeHearing } from '../voice/hear-file.ts';
import { writeWithDuration } from './recording-duration.ts';
import { SOUND, type Recording } from './recording-log.ts';
import { PENDING, type Said } from './recording-summary.ts';
import { fit, storeTracks } from './recording-tracks.ts';
import { BROKE_OFF, clock, day, lasted, naming, transcriptHead, two } from './recording-text.ts';

/** Its message, when that was sent and the log does not say so (a crash or an error right after it). Also one that a person deleted since: it does not come back. */
export function sentRecording(s: RuntimeServices, rec: Recording, conversationId: string | undefined): string | undefined {
  if (!conversationId) return;
  const message = messageIdFor(rec.start.conversationId, rec.start.id, 0);
  // deleted: the mark in its place says so, or the change list: deleted on another device whose mark has not come yet, or gone as an old line (chat/old-lines.ts)
  const deleted = () => s.db.get(`SELECT id FROM messages WHERE conversation_id = ? AND kind = 'status' AND json_extract(meta, '$.status.details.tombstone') = ?
    UNION ALL SELECT id FROM feed WHERE kind = 'messages' AND id = ? LIMIT 1`, [conversationId, message, message]);
  return s.chats.message(message) || deleted() ? message : undefined;
}

/** The destination is checked again after these files have been stored. */
export async function recordingMessage(s: RuntimeServices, free: (dir: string) => Promise<number | undefined>, rec: Recording, said: Said[]) {
  const { startedAt, title } = rec.start;
  const long = Math.max(0, rec.end!.at - startedAt);
  const when = new Date(startedAt);
  const name = `${fit(title.replace(/[^\p{L}\p{N} _-]+/gu, ' ').trim(), 120) || 'Meeting'} ${when.getFullYear()}-${two(when.getMonth() + 1)}-${two(when.getDate())} ${two(when.getHours())}.${two(when.getMinutes())}`;
  const names = [...new Set(said.map((line) => line.name))];
  const lost = [...rec.turns.values()].filter((turn) => turn.lost).length;
  const words = said.length > lost;
  const transcript = [transcriptHead(title), `${day(startedAt)}, ${lasted(long)}. Spoke: ${names.join(', ')}.`, ...said.map((line) => `[${clock(line.at)}] ${line.name}: ${line.text}`)].join('\n\n') + '\n'; // Markdown joins single lines: each is a paragraph, here and in the message
  const attachments: Attachment[] = [];
  const named = path.join(rec.dir, `${name}.webm`);
  if (rec.bytes) {
    if (!(await writeWithDuration(path.join(rec.dir, SOUND), named, long))) await copyFile(path.join(rec.dir, SOUND), named);
    const sound = await s.files.putPath(named, 'audio/webm');
    attachments.push({ ...toAttachment(sound), mime: 'audio/webm', durationMs: long }); // the store names every WebM video/webm by its bytes; the chat shows a player at once
    if (words) storeHearing(s, sound.id, transcript);
    await rm(named, { force: true }).catch(() => undefined); // stored: the room is for what follows
  }
  if (words) attachments.push(toAttachment(await s.files.put(Buffer.from(transcript, 'utf8'), `${name} transcript.md`, 'text/markdown')));
  // Each speaker's own file comes last: it never keeps the mix from the chat.
  const { attachments: own, tracks, lacking } = await storeTracks(s, free, rec, name);
  attachments.push(...own);
  const body = [
    `**Recording of this meeting** · ${day(startedAt)} · ${lasted(long)}`,
    ...(names.length ? [`Spoke: ${names.join(', ')}`] : []),
    ...(BROKE_OFF[rec.end!.why] ? [naming(BROKE_OFF[rec.end!.why]!, rec.end!.who)] : []),
    ...(!rec.bytes ? ['No sound of it was kept.'] : []),
    ...lacking,
    ...(lost && !words ? ['Nothing here could turn the spoken words into text, so there is no transcript and no summary.'] : []),
    ...(lost && words ? [`${lost === 1 ? 'One spoken part' : `${lost} spoken parts`} could not be turned into text; the transcript marks ${lost === 1 ? 'it' : 'them'}.`] : []),
    ...(!lost && !words ? ['No words were heard in it.'] : []),
    ...(words ? [PENDING] : []),
  ].join('\n\n');
  return { body, attachments, tracks, names, lost };
}
