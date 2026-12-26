// The composer's recordings (F23, owner 16.11.2026: audio and video "direkt angehängt an die Nachricht, also nicht
// transkribiert"): the key a chat's take is kept under until the draft holds it (IndexedDB 'take:composer-v2:<identity>:<chat ref>',
// pwa/takes.ts, written by blocks/ui/recorder.ts – never one of an ask widget's keys), its file name, and the one upload
// that turns it into an attachment chip of the draft: chunked with progress (lib/files.ts uploadBlob, a person's device
// with the chat's id) and, like any recording or video, not bound to the 20 MB of other files – the runtime's chunk
// sessions bound it (300 MB, refused here before a byte goes). A scoped recovery copy survives competing draft saves. A second Attach of a chat
// while one runs joins it, so a take never goes in twice. Send waits while a chat's composer holds a take (holdsTake).
// Owns: the key, the names, attachTake, uploadMedia and which chats attach right now.
// Never: records, renders, or releases the backup on draft save.

import { signal } from '@preact/signals';
import type { Attachment } from '../../../shared/model/chat.ts';
import { heldTakes } from '../../blocks/ui/media-devices.ts';
import { MEDIA_MAX_BYTES, uploadMedia as mediaUpload, type UploadRpc } from '../../lib/files.ts';
import { platform } from '../../lib/platform.ts';
import { checkChatTarget } from '../../lib/chat-target.ts';
import { recordKeyFor } from '../../pwa/take-rows.ts';
import { authorConnected } from '../../lib/draft-author.ts';
import { takeExtension, takeTime } from '../../lib/take-name.ts';
import { forgetAttached, keepAttached, recoverAttached, sameTake, takeGone, type AttachedTake, type TakeRef } from '../../pwa/takes.ts';
import { draftFor, draftKnown, draftScope, draftTarget, draftsReady, saveDraftNow, updateDraft } from './draft.ts';

export type RecordKind = 'audio' | 'video';

/** Where a chat's composer keeps its take until the draft holds it (and the take guard's key). */
export function recordKey(conversationId: string): string {
  return recordKeyFor(draftScope(), draftTarget(conversationId)?.chatRef ?? '');
}
export { recordKeyFor };

// Local only: never put a browser's take id on an uploaded file.
const captures = new WeakMap<Attachment, { key: string; ref: AttachedTake }>();
export function recordingsOf(files: Attachment[], key?: string): AttachedTake[] {
  return files.flatMap((file) => {
    const capture = captures.get(file);
    return capture && capture.key === key ? [capture.ref] : [];
  });
}

export function linkChips(files: Attachment[], refs: AttachedTake[], key?: string): void {
  if (!key) return;
  for (const ref of refs) {
    const chip = files.find((file) => file.fileId === ref.fileId);
    if (chip) captures.set(chip, { key, ref });
  }
}

export function forgetChip(conversationId: string, file: Attachment): void {
  const capture = captures.get(file);
  if (capture && capture.key === recordKey(conversationId)) void forgetAttached(capture.key, capture.ref);
}

/** Match surviving chips to their local ids; a missing one is offered again – once the draft is known: until the PC's drafts
 * are here nobody can say that a chip is missing (RecordBar.tsx looks again when they arrive). */
export async function recoverChips(conversationId: string): Promise<void> {
  const key = recordKey(conversationId);
  const field = draftFor(conversationId);
  const same = () => recordKey(conversationId) === key && draftFor(conversationId) === field;
  await draftsReady();
  if (!key || !same()) return;
  return recoverAttached(key, (ref) => {
    if (!same()) return undefined;
    const chip = field.peek().attachments.find((file) => file.fileId === ref.fileId);
    if (!chip) return draftKnown(conversationId) ? false : undefined;
    const known = captures.get(chip);
    if (known) return known.key === key && sameTake(known.ref, ref);
    captures.set(chip, { key, ref });
    return true;
  });
}

/** "Recording 2026-11-16 14-03.webm" / "Video 2026-11-16 14-03.webm". */
export function recordName(mime: string, at: Date): string {
  return `${mime.startsWith('video/') ? 'Video' : 'Recording'} ${takeTime(at)}.${takeExtension(mime)}`;
}

/** "Photo 2026-11-16 14-03.jpg": a frame of the camera's preview. */
export function photoName(at: Date): string {
  return `Photo ${takeTime(at)}.jpg`;
}

/** A recording or a video (Send's 20 MB of other files do not bind it). */
export function isMedia(file: { type: string }): boolean {
  return /^(audio|video)\//.test(file.type);
}

/** A touch device's browser or phone app: Take photo and Record video are the camera app's (<input capture>). */
export function phoneCamera(): boolean {
  return platform === 'pwa' && typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
}

export { MEDIA_MAX_BYTES } from '../../lib/files.ts';

/** Capture the intended chat and author before the first read, never after reconnecting. */
export function chatUploadGuard(conversationId: string): () => void {
  const target = draftTarget(conversationId);
  const author = draftScope();
  if (!target) throw new Error('Waiting for this chat to reconnect.');
  const check = () => {
    if (!author || draftScope() !== author) throw new Error('The active user changed. The recording was not discarded.');
    if (!authorConnected()) throw new Error('Connect to attach the file.');
    checkChatTarget(target);
  };
  check();
  return check;
}

/** One recording or video into the store for this chat (lib/files.ts uploadMedia), only while its author is the one connected. */
export async function uploadMedia(blob: Blob, name: string, conversationId: string, onProgress?: (ratio: number) => void, via?: UploadRpc): Promise<Attachment> {
  if (blob.size > MEDIA_MAX_BYTES) throw new Error(`${name} is larger than 300 MB.`);
  const target = draftTarget(conversationId);
  if (!target) throw new Error('Waiting for this chat to reconnect.');
  return mediaUpload(blob, name, target, onProgress, via, chatUploadGuard(conversationId));
}

/** Chats whose take is being attached right now. */
export const attachingIn = signal<ReadonlySet<string>>(new Set());
const running = new Map<string, { take: TakeRef; job: Promise<Attachment> }>();

/** The take a chat attaches right now (a revisit waits for it instead of offering it again). */
export function attachingTake(conversationId: string): Promise<Attachment> | undefined {
  return running.get(recordKey(conversationId))?.job;
}

export interface TakeToAttach extends TakeRef {
  seconds?: number;
  blob: Blob;
  mime: string;
}

/**
 * The take becomes an attachment chip of the chat's draft; after the draft is saved the independent copy waits
 * for confirmation of this message. Rejects when the upload failed – the stored copy stays for Attach (or the next visit). A call while the
 * same take is still on its way returns that one. Distinct takes wait their turn.
 */
export function attachTake(conversationId: string, take: TakeToAttach, options: { onProgress?: (ratio: number) => void; via?: UploadRpc; now?: Date } = {}): Promise<Attachment> {
  const key = recordKey(conversationId);
  const field = draftFor(conversationId);
  const checkSession = () => {
    if (!key || recordKey(conversationId) !== key || draftFor(conversationId) !== field) throw new Error('The active user changed. The recording was not discarded.');
  };
  const pending = running.get(key);
  if (pending) {
    if (sameTake(pending.take, take)) return pending.job;
    // A different take must not mistake the first upload's success for its own.
    const next = () => { checkSession(); return attachTake(conversationId, take, options); };
    return pending.job.then(next, next);
  }
  const job = (async () => {
    checkSession();
    const mime = take.mime.split(';')[0].trim() || take.blob.type.split(';')[0].trim() || 'application/octet-stream';
    const name = take.blob instanceof File && take.blob.name ? take.blob.name : recordName(mime, options.now ?? new Date());
    const attachment = await uploadMedia(new Blob([take.blob], { type: mime }), name, conversationId, options.onProgress, options.via);
    const gone = await takeGone(key, take); // an upload takes long enough for another window to send or discard it
    checkSession();
    const chips = field.peek().attachments;
    // the same bytes are the same file id: an Attach again after an answer that got lost adds no second chip
    const index = chips.findIndex((chip) => chip.fileId === attachment.fileId);
    if (gone && index < 0) throw new Error('Another window attached, sent or discarded this recording.');
    // runtime/rpc/handlers/system.ts draftAttachments only keeps the first 20.
    if ((index < 0 ? chips.length : index) >= 20) throw new Error('Remove a file first. A draft can hold 20 attachments.');
    if (index < 0) updateDraft(conversationId, { attachments: [...chips, attachment] });
    const saved = await saveDraftNow(conversationId);
    checkSession();
    const current = field.peek().attachments;
    if (!saved || !current.some((chip) => chip.fileId === attachment.fileId)) {
      // Undo only the chip we added. The field and its other chips might have changed while the PC answered.
      if (current.includes(attachment) && index < 0) updateDraft(conversationId, { attachments: current.filter((chip) => chip !== attachment) });
      throw new Error('The draft was not saved. Try attaching the recording again.');
    }
    const { id, at, blob, seconds = 0 } = take;
    const fileId = attachment.fileId;
    await keepAttached(key, { id, at, blob, seconds, mime: take.mime }, fileId);
    const chip = current.find((file) => file.fileId === fileId)!;
    checkSession();
    captures.set(chip, { key, ref: { id, at, fileId } });
    return attachment;
  })();
  running.set(key, { take, job });
  attachingIn.value = new Set([...attachingIn.peek(), key]);
  const done = () => {
    running.delete(key);
    const next = new Set(attachingIn.peek());
    next.delete(key);
    attachingIn.value = next;
  };
  job.then(done, done);
  return job;
}

/** The chat's composer records, attaches or holds a take that is not in the draft yet: Send waits for it. */
export function holdsTake(conversationId: string): boolean {
  return heldTakes.value.has(recordKey(conversationId)) || attachingIn.value.has(recordKey(conversationId));
}
