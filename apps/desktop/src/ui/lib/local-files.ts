// Files chosen in a chat or task line belong to that field immediately. The draft and the outgoing
// line use the same local id until the PC acknowledges them. A reconnect may mean a different PC.
// An upload a lost connection stopped goes on with the next try (chunk-upload.ts), under the local id.
// Owns: validation, upload sharing on one connection, cleanup, and what the field says of a file this device can't read or store. Never: sends a message or owns retries.
import type { Attachment } from '../../shared/model/chat.ts';
import { MAX_FILE_BYTES, tooLargeToSend, UploadRefused, toAttachment, uploadBlob, uploadMedia, uploadRef } from './files.ts';
import { forgetUpload } from './chunk-upload.ts';
import { forgetPicked, isLocalFile, keepPicked, pickedScope, readPicked, savedPicked, unreadPicked } from './local-file-store.ts';
import { isPersonSession } from './people.ts';
import { rpc, RpcError } from './rpc.ts';
import { sessionConfirmed } from './session.ts';
import { iosStoreTextOnly, isAudioUpload } from './store-text-only.ts';
import { pushToast, toastError } from './toasts.ts';

export { isLocalFile, localFileBlob } from './local-file-store.ts';

export function stageFile(file: File, options: { conversationId?: string; media?: boolean } = {}): Attachment {
  const { conversationId } = options;
  const media = !!(conversationId && options.media && /^(audio|video)\//.test(file.type));
  if (file.size > MAX_FILE_BYTES) throw new UploadRefused(tooLargeToSend(file.name));
  if (iosStoreTextOnly() && isAudioUpload(file.type, file.name)) throw new UploadRefused('Audio uploads are unavailable in this app.');
  const fileId = keepPicked({ blob: file, name: file.name, conversationId, media });
  return { fileId, name: file.name, mime: file.type || 'application/octet-stream', size: file.size };
}

const unreadable = (name: string | undefined) => new UploadRefused(`${name || 'The file'} could not be read`);

/** Refused when the browser can't read the file at all; any other error means it is only in memory. */
export async function saveLocalFile(id: string): Promise<void> {
  if (!isLocalFile(id) || await savedPicked(id)) return;
  const unread = unreadPicked(id);
  if (unread !== undefined) throw unreadable(unread);
  throw new Error('This file is only in memory. Keep the app open until it has been sent.');
}

/** Stores a file just put into a field. One that can't be read leaves the field again (drop: was it still there?) and says so. */
export async function holdChip({ fileId }: Attachment, drop: () => boolean, conversationId?: string): Promise<void> {
  try { await saveLocalFile(fileId); }
  catch (error) {
    if (!(error instanceof UploadRefused)) toastError(error, 'Not saved on this device');
    else if (drop()) pushToast({ tone: 'error', title: error.message, body: 'Please add it again.', conversationId }, 0);
  }
}

const uploads = new Map<string, { ticket: symbol; scope: string; conversationId?: string; result: Promise<Attachment> }>();
rpc.onOpen(() => uploads.clear());

/** One upload even when Send races the draft save; no previous answer reused on another connection or in another chat. */
export async function uploadLocalFile(file: Attachment, conversationId?: string): Promise<Attachment> {
  const id = file.fileId;
  if (!isLocalFile(id)) return file;
  const scope = pickedScope();
  const ticket = Symbol();
  const checkLink = (active?: symbol) => {
    if (!sessionConfirmed() || rpc.status.peek() !== 'open' || pickedScope() !== scope || (active && uploads.get(id)?.ticket !== active)) {
      throw new RpcError({ code: 'unavailable', message: 'Waiting for the connection.' });
    }
  };
  checkLink();
  const running = uploads.get(id);
  if (running?.scope === scope && running.conversationId === conversationId) return running.result;
  const result = (async () => {
    const picked = await readPicked(id);
    checkLink(ticket);
    if (!picked || picked.conversationId !== conversationId) throw new UploadRefused(`${file.name} could not be recovered`);
    // Reading each slice is asynchronous. Never queue its bytes on a later connection.
    const beforeCall = () => checkLink(ticket);
    // `rpc` itself, no wrapper: a phone keeps the file it sent (lib/files.ts keepSent)
    const uploaded = picked.media && conversationId ? await uploadMedia(picked.blob, picked.name, conversationId, undefined, rpc, beforeCall, id)
      // a person's device sends chunks only; without a chat they are for their own to-do (runtime/people/uploads.ts)
      : toAttachment(!conversationId && isPersonSession() ? await uploadBlob(picked.blob, picked.name, undefined, rpc, undefined, undefined, beforeCall, id)
        : await uploadRef(picked.blob, picked.name, rpc, undefined, { conversationId, beforeCall, resume: id }));
    checkLink(ticket);
    return uploaded;
  })();
  uploads.set(id, { ticket, scope, conversationId, result });
  try { return await result; }
  catch (error) {
    if (uploads.get(id)?.result === result) uploads.delete(id);
    throw error instanceof DOMException && /^Not(Readable|Found)Error$/.test(error.name) ? unreadable(file.name) : error;
  }
}

export async function dropLocalFile(id: string): Promise<void> {
  uploads.delete(id);
  forgetUpload(id);
  await forgetPicked(id);
}
