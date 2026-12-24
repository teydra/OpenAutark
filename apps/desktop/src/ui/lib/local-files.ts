// Files chosen in a chat or task line belong to that field immediately. The draft and the outgoing
// line use the same local id until the PC acknowledges them. A reconnect may mean a different PC.
// Owns: validation, upload sharing on one connection and cleanup. Never: sends a message or owns retries.
import type { Attachment } from '../../shared/model/chat.ts';
import { MAX_FILE_BYTES, MEDIA_MAX_BYTES, UploadRefused, toAttachment, uploadBlob, uploadMedia, uploadRef, type UploadRpc } from './files.ts';
import { forgetPicked, isLocalFile, keepPicked, pickedScope, readPicked, savedPicked } from './local-file-store.ts';
import { isPersonSession } from './people.ts';
import { rpc, RpcError } from './rpc.ts';
import { sessionConfirmed } from './session.ts';
import { iosStoreTextOnly, isAudioUpload } from './store-text-only.ts';

export { isLocalFile, localFileBlob } from './local-file-store.ts';

export function stageFile(file: File, options: { conversationId?: string; media?: boolean } = {}): Attachment {
  const { conversationId } = options;
  const media = !!(conversationId && options.media && /^(audio|video)\//.test(file.type));
  if (file.size > (media ? MEDIA_MAX_BYTES : MAX_FILE_BYTES)) throw new UploadRefused(`${file.name} is larger than ${media ? 300 : 20} MB.`);
  if (iosStoreTextOnly() && isAudioUpload(file.type, file.name)) throw new UploadRefused('Audio uploads are unavailable in this app.');
  const fileId = keepPicked({ blob: file, name: file.name, conversationId, media });
  return { fileId, name: file.name, mime: file.type || 'application/octet-stream', size: file.size };
}

export async function saveLocalFile(id: string): Promise<void> {
  if (isLocalFile(id) && !(await savedPicked(id))) throw new Error('This file is only in memory. Keep the app open until it has been sent.');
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
    const via: UploadRpc = { call(method, params) { checkLink(ticket); return rpc.call(method, params); } };
    const uploaded = picked.media && conversationId ? await uploadMedia(picked.blob, picked.name, conversationId, undefined, via)
      // a person's device sends chunks only; without a chat they are for their own to-do (runtime/people/uploads.ts)
      : toAttachment(!conversationId && isPersonSession() ? await uploadBlob(picked.blob, picked.name, undefined, via)
        : await uploadRef(picked.blob, picked.name, via, undefined, { conversationId }));
    checkLink(ticket);
    return uploaded;
  })();
  uploads.set(id, { ticket, scope, conversationId, result });
  try { return await result; }
  catch (error) {
    if (uploads.get(id)?.result === result) uploads.delete(id);
    throw error;
  }
}

export async function dropLocalFile(id: string): Promise<void> {
  uploads.delete(id);
  await forgetPicked(id);
}
