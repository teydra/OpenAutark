// Files chosen in a chat or task line belong to that field immediately. The draft and the outgoing
// line use the same local id until the PC acknowledges them. A reconnect may mean a different PC.
// An upload a lost connection stopped goes on with the next try (chunk-upload.ts), under the local id.
// Owns: validation, upload sharing on one connection, cleanup, and what the field says of a file this device can't read or store. Never: sends a message or owns retries.
import type { Attachment } from '../../shared/model/chat.ts';
import type { ChatTarget } from './chat-target.ts';
import { forgetUpload } from './chunk-upload.ts';
import { localAuthor } from './draft-author.ts';
import { MAX_FILE_BYTES, tooLargeToSend, UploadRefused, toAttachment, uploadBlob, uploadMedia, uploadRef } from './files.ts';
import { forgetPicked, isLocalFile, keepPicked, ownPick, pickedScope, readPicked, savedPicked, unreadPicked } from './local-file-store.ts';
import { isPersonSession } from './people.ts';
import { rpc, RpcError } from './rpc.ts';
import { sessionConfirmed, sessionConnection } from './session.ts';
import { iosStoreTextOnly, isAudioUpload } from './store-text-only.ts';
import { pushToast, toastError } from './toasts.ts';

export { isLocalFile, localFileBlob } from './local-file-store.ts';

export function stageFile(file: File, options: { conversationId?: string; chatRef?: string; media?: boolean } = {}): Attachment {
  const { conversationId, chatRef } = options;
  const media = !!(conversationId && options.media && /^(audio|video)\//.test(file.type));
  if (file.size > MAX_FILE_BYTES) throw new UploadRefused(tooLargeToSend(file.name));
  if (iosStoreTextOnly() && isAudioUpload(file.type, file.name)) throw new UploadRefused('Audio uploads are unavailable in this app.');
  const fileId = keepPicked({ blob: file, name: file.name, conversationId, chatRef, media });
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

const uploads = new Map<string, { ticket: symbol; scope: string; connection: number; target?: ChatTarget; result: Promise<Attachment> }>();
const dropping = new Set<string>();
rpc.onOpen(() => {
  // A pull-down also emits rpc.open, without changing the connection.
  const current = sessionConnection();
  for (const [id, upload] of uploads) if (upload.connection !== current) uploads.delete(id);
});

/** One upload even when Send races the draft save; no previous answer reused on another connection or in another chat. */
export async function uploadLocalFile(file: Attachment, target?: ChatTarget): Promise<Attachment> {
  const id = file.fileId;
  if (!isLocalFile(id)) return file;
  const scope = pickedScope(), connection = sessionConnection(), author = localAuthor();
  if (target !== undefined && (!target?.conversationId || !target.chatRef)) throw new Error('Waiting for this chat to reconnect.');
  const chat = target && { conversationId: target.conversationId, chatRef: target.chatRef };
  const checkChat = chat && (await import('./chat-target.ts')).checkChatTarget;
  const ticket = Symbol();
  const checkLink = (active?: symbol) => {
    if (dropping.has(id) || !sessionConfirmed() || rpc.status.peek() !== 'open' || sessionConnection() !== connection
      || pickedScope() !== scope || !author || author !== localAuthor() || (active && uploads.get(id)?.ticket !== active)) {
      throw new RpcError({ code: 'unavailable', message: 'Waiting for the connection.' });
    }
    if (chat && checkChat) checkChat(chat);
  };
  checkLink();
  if (!ownPick(id, chat?.chatRef)) throw new UploadRefused(`${file.name} could not be recovered`);
  const finish = async (result: Promise<Attachment>, active: symbol) => {
    try {
      const shared = await result;
      checkLink(active);
      return shared;
    } catch (error) { checkLink(); throw error; }
  };
  const running = uploads.get(id);
  if (running?.scope === scope && running.target?.chatRef === chat?.chatRef && running.target?.conversationId === chat?.conversationId
    && running.connection === connection) return finish(running.result, running.ticket);
  const result = (async () => {
    const picked = await readPicked(id);
    checkLink(ticket);
    if (!picked || picked.chatRef !== chat?.chatRef || !!picked.conversationId !== !!chat) throw new UploadRefused(`${file.name} could not be recovered`);
    // Reading each slice is asynchronous. Never queue its bytes on a later connection.
    const beforeCall = () => checkLink(ticket);
    // `rpc` itself, no wrapper: a phone keeps the file it sent (lib/files.ts keepSent)
    const uploaded = picked.media && chat ? await uploadMedia(picked.blob, picked.name, chat, undefined, rpc, beforeCall, id)
      // a person's device sends chunks only; without a chat they are for their own to-do (runtime/people/uploads.ts)
      : toAttachment(!chat && isPersonSession() ? await uploadBlob(picked.blob, picked.name, undefined, rpc, undefined, undefined, beforeCall, id)
        : await uploadRef(picked.blob, picked.name, rpc, undefined, { ...chat, beforeCall, resume: id }));
    checkLink(ticket);
    return uploaded;
  })().catch((error: unknown) => {
    // All waiters see the same refusal, or none if the file or attempt went away before the answer.
    try { checkLink(ticket); }
    finally { if (uploads.get(id)?.ticket === ticket) uploads.delete(id); }
    throw error instanceof DOMException && /^Not(Readable|Found)Error$/.test(error.name) ? unreadable(file.name) : error;
  });
  uploads.set(id, { ticket, scope, target: chat, connection, result });
  return finish(result, ticket);
}

export async function dropLocalFile(id: string, chatRef?: string): Promise<void> {
  if (!ownPick(id, chatRef) || dropping.has(id)) return;
  dropping.add(id);
  if (uploads.get(id)?.target?.chatRef === chatRef) uploads.delete(id);
  forgetUpload(id);
  try { await forgetPicked(id, chatRef); }
  finally { dropping.delete(id); }
}
