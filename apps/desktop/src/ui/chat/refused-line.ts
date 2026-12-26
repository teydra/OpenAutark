// A line the PC refused, back in its chat's field beside what the person wrote meanwhile.
// Owns: what counts as a refusal and its words, merging the line into the field without the files this device lost, and keeping the recordings of its chips there. Never: delivery, or the outbox's
// entries (pending-sends.ts – the refused entry stays the recovery copy until storage holds the field and its recordings).
import type { Attachment } from '../../shared/model/chat.ts';
import { UploadRefused } from '../lib/files.ts';
import { unreadPicked } from '../lib/local-file-store.ts';
import { isLocalFile, localFileBlob } from '../lib/local-files.ts';
import { RpcError } from '../lib/rpc.ts';
import { heldKey, takeStore } from '../lib/take-store.ts';
import { draftFor, isBlank, updateDraft } from './composer/draft.ts';
import { joinMarks } from './composer/draft-marks.ts';
import { markDictated } from './composer/draft-speech.ts';
import { keepTake } from './composer/draft-takes.ts';
import type { OutboxLine } from './outbox-line.ts';

const BACK = ' Your message is back in the field.';

/**
 * The PC answered, or a held piece can never be uploaded (UploadRefused: too big, no audio here): it will not take this line,
 * however often (a lost link, a page that could not reach one or an unexpected failure is no answer: it keeps waiting).
 */
export const refusal = (error: unknown): boolean => error instanceof UploadRefused || (error instanceof RpcError && error.code !== 'unavailable');

/** The reason in plain words for the line above the field (the PC's own sentence when it gave one, at most 120 characters). */
export function notSentText(error: unknown): string {
  const code = error instanceof RpcError ? error.code : '';
  const reason = code === 'not_found' ? 'this chat is gone' : code === 'forbidden' ? "you can't write in this chat"
    : error instanceof Error && error.message ? error.message.replace(/[.\s]+$/, '').slice(0, 120) : 'the PC did not take it';
  return `Not sent: ${reason}.${BACK}`;
}

/** Without the picked files this device can't read or no longer has: such a chip could never be sent, so the notice names them. */
export async function withoutLost(line: OutboxLine): Promise<OutboxLine> {
  const lost: Attachment[] = [];
  for (const file of line.attachments) {
    if (isLocalFile(file.fileId) && (unreadPicked(file.fileId) !== undefined || !(await localFileBlob(file.fileId)))) lost.push(file);
  }
  if (!lost.length) return line;
  const left = { ...line, attachments: line.attachments.filter((file) => !lost.includes(file)) };
  const refused = isBare(left) ? line.refused!.replace(BACK, '') : line.refused!;
  return { ...left, refused: `${refused} Please add ${lost.map((file) => file.name).join(', ')} again.` };
}

/** Nothing of it is left to put into the field. */
export const isBare = (line: OutboxLine): boolean => !line.text && !line.attachments.length && !line.secrets?.length;

/** Its text, files, secrets and reply into the field; what the field already has of its files stays there once. */
export function giveBack(line: OutboxLine): void {
  const now = draftFor(line.conversationId).peek();
  const files: Attachment[] = [];
  for (const file of line.attachments) {
    const lost = heldKey(file.fileId) && !line.held?.[file.fileId];
    if (line.marks?.dictated?.some((span) => span.file === file.fileId)) keepTake(line.conversationId, file, line.held?.[file.fileId]); // its words name it again
    else if (!lost && !now.attachments.some((other) => other.fileId === file.fileId)) files.push(file);
  }
  const empty = isBlank(now);
  const picked = !!now.replyTo && now.replyTo !== line.replyTo; // a reply chosen while the line was out: the newer pick holds, and the notice says so
  const notSent = line.refused! + (empty && picked ? ' It replies to the message you picked since.' : ''); // stays above the field until the next Send or a dismiss (composer/draft.ts Draft.notSent)
  const level = line.body === line.text.trim() && line.as !== 'silent' ? line.as : line.level; // the level it went out at – unless the text itself (a /command) carries it
  const returnedIds = [...new Set([...(now.returnedIds ?? []), ...(line.returnedIds ?? []), line.id])];
  if (empty) updateDraft(line.conversationId, { text: line.text, secrets: line.secrets, level, replyTo: picked ? now.replyTo : line.replyTo, marks: line.marks, attachments: files, notSent, returnedIds });
  else updateDraft(line.conversationId, { text: [now.text, line.text].filter(Boolean).join('\n\n'), attachments: [...now.attachments, ...files], secrets: [...(now.secrets ?? []), ...(line.secrets ?? [])], marks: joinMarks(now.marks, line.marks, now.text ? now.text.length + 2 : 0), notSent, returnedIds });
  const recording = files.find((file) => file.fileId === line.speech?.recording)?.fileId;
  if (line.speech) markDictated(line.conversationId, empty ? recording : undefined); // beside other words it is dictated text with its recording
}

/** The recordings of its chips in the field, held under their own keys again (they play at once); true once storage has them all. */
export async function returnPieces(line: OutboxLine): Promise<boolean> {
  const kept = await Promise.all(draftFor(line.conversationId).peek().attachments.map((file) => {
    const key = heldKey(file.fileId);
    const blob = line.held?.[file.fileId];
    return !key || !blob || takeStore.putBack(key, blob, file.name, line.conversationId);
  }));
  return kept.every(Boolean);
}