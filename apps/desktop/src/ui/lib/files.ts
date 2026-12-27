// File helpers for the UI: upload browser File/Blob objects to the blob store (inline for
// small files, in ≤ 4 MB chunks above that – the PWA's /ws frame limit is 6 MB) and turn stored
// file ids into object URLs for previews/avatars (cached; by itself a page loads at most PREVIEW_MAX – identity-sync P8: on
// a phone's link read in 1 MiB pieces, file-link.ts; past PREVIEW_KEEP bytes the least recently
// drawn go first – never one a mounted component holds through useFileUrl – and load again when drawn). 08.12.2026: a
// phone has no streaming route, so a bigger video, recording or picture (a 39 s 1080×1920 export, its light copy 12 MB)
// is loaded when the person asks for it, whatever its size (blocks/ui/media-link.tsx, chat/PhoneFiles.tsx).
// 22.12.2026: profile pictures and logos (pictureUrl) come from this device first (pwa/kept-pictures.ts); one that did not
// load is asked for again when the connection opens.
// 24.12.2026: in a phone app what was loaded or sent once is kept there (pwa/kept-files.ts) and read from there first, also
// without a connection; two that ask for the same file at once share one load.
// A chat file always uses chunks (also one small file from the owner): only that method binds the bytes to the chat.
// Owns: the inline/chunked choice (the chunks themselves: chunk-upload.ts), the preview URL cache, the size limits of reading a stored file.
// Never: keeps file bytes in signals, or holds more than one chunk of a large file in memory.

import { iosStoreTextOnly, isAudioUpload } from './store-text-only.ts';
import { signal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import type { Signal } from '@preact/signals';
import type { Attachment } from '../../shared/model/chat.ts';
import type { FileRef } from '../../shared/model/system.ts';
import { sendChunks, toBase64, UploadRefused, type UploadRpc } from './chunk-upload.ts';
import { isLocalFile, localFileBlob, pickedScope } from './local-file-store.ts';
import type { ChatTarget } from './chat-target.ts';
import { checkAuthor, localAuthor } from './draft-author.ts';
import { sessionConnection, takesAnySize } from './session.ts';
import { FileTooLarge, GIVE_UP_MS, overLimit, PIECES, piecesOverLink, readOverLink, settled } from './file-link.ts';
import { rpc, RpcError } from './rpc.ts';
import { onPhoneLink } from '../pwa/phone-link.ts';
import { SILENT, within } from '../pwa/kept-file-rows.ts';
import { keepPicture, keptPicture } from '../pwa/kept-pictures.ts';
import { dropFiles, filesReady, holdsLate, keepFile, KEPT_FILE_MAX, keptFile, keptFor, keptRef, rememberRef } from '../pwa/kept-files.ts';

export { toBase64, UploadRefused, type UploadRpc } from './chunk-upload.ts';
export { FileTooLarge, GIVE_UP_MS, megabytes, overLimit, readOverLink, settled, type PieceDeps } from './file-link.ts';

/** An older PC without anySizeUpload ends an upload at this size. */
export const MAX_FILE_BYTES = 300 * 1024 * 1024;
/** The most one file sent from here may have; a larger one is refused before it goes. No limit where the PC looks at its free disk space instead (runtime/files/room.ts): it says at the first chunk when the file has no room. */
export const maxFileBytes = (): number => (takesAnySize() ? Number.POSITIVE_INFINITY : MAX_FILE_BYTES);
/** What the person reads of a file over MAX_FILE_BYTES, with an older PC. */
export const tooLargeToSend = (name: string): string => `${name} is larger than ${MAX_FILE_BYTES / (1024 * 1024)} MB.`;
/** Chunk size of files.uploadChunk (4 MB raw ≈ 5.6 MB base64, below the 6 MB frame limit). */
export const CHUNK_BYTES = 4 * 1024 * 1024;

/**
 * On a phone's link a chunk is small: through the meeting server a device past its day's budget gets about 16,000 bytes/s, and a
 * minute without an answer counts as a dead line (line-waits.ts). 512 KB take about 44 s there; 4 MB never arrived.
 */
export const LINK_CHUNK_BYTES = 512 * 1024;
const chunkHere = (): number => (onPhoneLink() ? LINK_CHUNK_BYTES : CHUNK_BYTES);

/**
 * Uploads a blob in chunks of `chunk` bytes (`files.uploadChunk`; ≤ 4 MB).
 * Only one chunk is held in memory at a time, so long recordings never sit in RAM twice.
 * `onProgress` gets 0..1; `resume` as in UploadTarget.
 */
export async function uploadBlob(blob: Blob, name: string, onProgress?: (ratio: number) => void, via: UploadRpc = rpc, chunk = chunkHere(), target?: ChatTarget, beforeCall?: () => void, resume?: string): Promise<FileRef> {
  if (blob.size > maxFileBytes()) throw new UploadRefused(tooLargeToSend(name));
  if (iosStoreTextOnly() && isAudioUpload(blob.type, name)) throw new UploadRefused('Audio uploads are unavailable in this app.');
  // Capture before the first read. Keep non-chat callers independent of store.ts (which loads drafts and their file helpers).
  if (target !== undefined && (!target?.conversationId || !target.chatRef)) throw new Error('Waiting for this chat to reconnect.');
  const chat = target && { conversationId: target.conversationId, chatRef: target.chatRef };
  const author = chat && localAuthor(), scope = chat && pickedScope(), connection = chat && sessionConnection();
  const check = chat && (await import('./chat-target.ts')).checkChatTarget;
  const guard = () => {
    beforeCall?.();
    if (chat && check) {
      checkAuthor(author!);
      if (scope !== pickedScope()) throw new Error('The active user changed. The upload stopped.');
      if (connection !== sessionConnection()) throw new Error('Connect to attach the file.');
      check(chat);
    }
  };
  // After a call too: neither a late answer nor a refusal is for another field.
  const file = await sendChunks(blob, name, { via, chunk, chat, beforeCall: guard, afterCall: chat ? guard : undefined, onProgress, resume });
  if (chat && onProgress) guard();
  return keepSent(file, blob, via);
}

/** One recording or video into the store for this chat, chunked (≤ 4 MB at a time in memory); `onProgress` gets 0..1, `beforeCall` and `resume` as in UploadTarget. */
export async function uploadMedia(blob: Blob, name: string, target: ChatTarget, onProgress?: (ratio: number) => void, via: UploadRpc = rpc, beforeCall?: () => void, resume?: string): Promise<Attachment> {
  if (blob.size > maxFileBytes()) throw new UploadRefused(tooLargeToSend(name));
  if (!target?.chatRef || !target.conversationId) throw new Error('Waiting for this chat to reconnect.');
  return toAttachment(await uploadBlob(blob, name, onProgress, via, undefined, target, beforeCall, resume));
}

/** Chat uploads carry both fields; other uploads may have just a guard. */
export interface UploadTarget {
  conversationId?: string;
  chatRef?: string;
  /** Check the intended recipient of the bytes immediately before every call, after the asynchronous read. */
  beforeCall?: () => void;
  /** Names this upload for the next try, which then goes on where a lost connection stopped it (chunk-upload.ts): the same file for the same chat. */
  resume?: string;
}

/** Uploads one file (≤ maxFileBytes()): one frame up to `chunk` bytes (4 MB, on a phone's link LINK_CHUNK_BYTES), chunked above; a chat file always chunked with its reference. */
export async function uploadRef(file: File | Blob, name?: string, via: UploadRpc = rpc, chunk = chunkHere(), target?: UploadTarget): Promise<FileRef> {
  if (file.size > maxFileBytes()) throw new UploadRefused(tooLargeToSend(name ?? (file as File).name ?? 'File'));
  const fileName = name ?? (file as File).name ?? 'file';
  if (iosStoreTextOnly() && isAudioUpload(file.type, fileName)) throw new UploadRefused('Audio uploads are unavailable in this app.');
  if (target && ('conversationId' in target || 'chatRef' in target)) {
    const { conversationId, chatRef, beforeCall, resume } = target;
    if (!conversationId || !chatRef) throw new Error('Waiting for this chat to reconnect.');
    return uploadBlob(file, fileName, undefined, via, chunk, { conversationId, chatRef }, beforeCall, resume);
  }
  if (file.size > chunk) return uploadBlob(file, fileName, undefined, via, chunk, undefined, target?.beforeCall, target?.resume);
  const bytes = new Uint8Array(await file.arrayBuffer());
  target?.beforeCall?.();
  return keepSent(await via.call('files.upload', { name: fileName, mime: file.type || undefined, dataBase64: toBase64(bytes) }), file, via);
}

/** What a phone sent stays on it from the sending itself: its picture and its recording are not loaded back. */
function keepSent(ref: FileRef, blob: Blob, via: UploadRpc): FileRef {
  if (onPhoneLink() && via === rpc && ref.size === blob.size) void keepFile(ref.id, blob.slice(0, blob.size, ref.mime), { ref });
  return ref;
}

/** A stored file as a message attachment. */
export function toAttachment(ref: FileRef): Attachment {
  return { fileId: ref.id, name: ref.name, mime: ref.mime, size: ref.size, width: ref.width, height: ref.height, durationMs: ref.durationMs };
}

/** Uploads one browser file and returns it as a message attachment. */
export async function uploadFile(file: File | Blob, name?: string, target?: UploadTarget): Promise<Attachment> {
  return toAttachment(await uploadRef(file, name, rpc, undefined, target));
}

const urls = new Map<string, Signal<string | null>>();
/** The most of a stored file a page loads by itself (a preview, a player, a picture). */
export const PREVIEW_MAX = 8 * 1024 * 1024;
/**
 * The `max` of a load somebody asked for on a phone: none (the 100 MB before were ours; the owner, 25.12.2026). Over PREVIEW_MAX
 * the page names the size and waits for a tap, because through the meeting server a file is a third more on the wire (base64)
 * out of the 256 MiB a PC gets there per day at full speed (runtime/devices/rendezvous/phone-traffic.ts RELAY_DAY_BUDGET).
 */
export const ANY_SIZE = Number.POSITIVE_INFINITY;

/**
 * 7-8.1 (a 25 MB and a 123 MB clip in a test chat showed as bare chips): why a picture or recording shows as a chip
 * instead of itself – its size over the preview limit, or its bytes not on this device. A click still opens it.
 */
export function notShownWhy(size: number, error?: unknown, max = PREVIEW_MAX): string {
  if (error instanceof FileTooLarge || size > max) return `Too large to show here (${overLimit(size, max)}) – click to open`;
  return 'Not loaded on this device – click to open';
}

/** Preview bytes the page keeps at most; past it the least recently drawn files that no mounted component holds go (their next draw loads them again). */
export const PREVIEW_KEEP = 48 * 1024 * 1024;
/** The cap trim() uses (PREVIEW_KEEP; a test sets a small one). */
export const previewLimit = { bytes: PREVIEW_KEEP };

/** A picked file that waits on this device (lib/local-file-store.ts): no PC has it yet, so it never goes over a link or into the kept files. */
async function pickedBlob(fileId: string): Promise<Blob> {
  const blob = await localFileBlob(fileId);
  if (!blob) throw new Error('This file is no longer on this device.');
  return blob;
}

async function readBlob(fileId: string, max: number, progress: (ratio: number) => void, enough: () => boolean = () => false): Promise<Blob> {
  if (onPhoneLink()) return readOverLink(fileId, max, progress, { ...PIECES, enough });
  const { dataBase64, mime } = await rpc.call('files.read', { id: fileId, maxBytes: max }).catch((error: unknown) => {
    const size = error instanceof RpcError ? (error.data.details as { size?: unknown } | undefined)?.size : undefined;
    throw typeof size === 'number' && size > max ? new FileTooLarge(size, max) : error;
  });
  const binary = atob(dataBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/** The reads over a phone's link that run now, by file and limit: a chat that draws a picture while its line fetches it asks once. `hear`: who waits for it, and whether they still do. */
const reads = new Map<string, { blob: Promise<Blob>; hear: Map<(ratio: number) => void, () => boolean> }>();

/**
 * A stored file's bytes: in a phone app from the phone when it holds them (whatever their size: they cost nothing there),
 * else from a PC and then kept – after they were handed out, so a full or failing storage never keeps a file from being shown.
 * A phone whose storage is slow asks the PC and goes on listening to the storage: the first of the two has the file, so a kept
 * one shows without a connection all the same. `over`: this caller no longer wants it; the link is read on only while somebody does.
 */
export async function readStored(fileId: string, max: number, progress: (ratio: number) => void = () => undefined, over: () => boolean = () => false): Promise<Blob> {
  if (isLocalFile(fileId)) return pickedBlob(fileId);
  if (!onPhoneLink()) return readBlob(fileId, max, progress);
  let slow: Blob | undefined;
  let came: (blob: Blob) => void = () => undefined;
  const late = new Promise<Blob>((resolve) => { came = resolve; });
  const held = await keptFile(fileId, (blob) => { slow = blob; came(blob); });
  if (held) return held;
  if (over()) throw new LoadStopped();
  const key = `${fileId}:${max}`;
  let running = reads.get(key);
  if (!running) {
    const hear = new Map([[progress, over]]);
    const end = () => { if (reads.get(key)?.hear === hear) reads.delete(key); };
    const enough = () => {
      if (slow !== undefined) return true;
      if (![...hear.values()].every((gone) => gone())) return false;
      end(); // whoever asks from now on starts a read of their own
      return true;
    };
    const linked = readBlob(fileId, max, (ratio) => { for (const one of hear.keys()) one(ratio); }, enough);
    running = { hear, blob: Promise.race([late, linked]).finally(end) };
    reads.set(key, running);
    running.blob.then((blob) => keepFile(fileId, blob), () => undefined);
  }
  running.hear.set(progress, over);
  return running.blob;
}

const KEPT_PIECE = 1024 * 1024;
/**
 * A stored file piece by piece, to save it: from this phone when it holds the file, else over the link and then kept, so it
 * saves again without a connection.
 */
export async function storedPieces(fileId: string, max: number, take: (bytes: Uint8Array<ArrayBuffer>, file: { mime: string; size: number }) => boolean | void, progress?: (ratio: number) => void): Promise<void> {
  const held = isLocalFile(fileId) ? await pickedBlob(fileId) : await keptFile(fileId);
  if (held) {
    for (let offset = 0; offset < held.size; offset += KEPT_PIECE) {
      const bytes = new Uint8Array(await held.slice(offset, offset + KEPT_PIECE).arrayBuffer());
      if (take(bytes, { mime: held.type, size: held.size }) === false) return;
      progress?.((offset + bytes.length) / held.size);
    }
    return;
  }
  let whole = await filesReady();
  let parts: Blob[] = [];
  let mime = '';
  await piecesOverLink(fileId, max, (bytes, file) => {
    whole &&= file.size <= KEPT_FILE_MAX;
    if (whole) { parts.push(new Blob([bytes])); mime = file.mime; }
    const on = take(bytes, file);
    if (on === false) { whole = false; parts = []; }
    return on;
  }, progress);
  if (whole) void keepFile(fileId, new Blob(parts, { type: mime }));
}

/**
 * What is known of a stored file (files.get). A phone that holds the file says it at once, also without a connection, and
 * asks the PC behind it: a file the PC no longer gives this person leaves the phone. While its storage is slow the first of
 * the two answers, as in readStored; an ask that only found no connection is no answer, the storage's own still comes.
 */
export async function fileFacts(fileId: string): Promise<FileRef> {
  const ask = () => rpc.call('files.get', { id: fileId }).then((ref) => { rememberRef(ref); return ref; }, (error: unknown) => {
    if (settled(error)) void dropFiles(keptFor(fileId));
    throw error;
  });
  let came: (ref: FileRef | undefined) => void = () => undefined;
  const late = new Promise<FileRef | undefined>((resolve) => { came = resolve; });
  const held = await keptRef(fileId, came);
  if (held) {
    if (rpc.status.peek() === 'open') ask().catch(() => undefined);
    return held;
  }
  const asked = ask().catch(async (error: unknown) => {
    const found = settled(error) ? undefined : await within(late, GIVE_UP_MS);
    if (found && found !== SILENT) return found;
    throw error;
  });
  return Promise.race([late.then((ref) => ref ?? asked), asked]);
}

const loads = new Map<string, Promise<string>>();
/** Loaded previews in the order they were last drawn (oldest first): their object URL and size. */
const kept = new Map<string, { url: string; bytes: number; blob: Blob }>();
let keptBytes = 0;
/** The maps this module keeps per file, for the unit tests: each stays bounded by the loads running or refused. */
export function loadBookkeeping(): { loads: number; arrived: number; refused: number } {
  return { loads: loads.size, arrived: arrived.size, refused: refused.size };
}

/** How many mounted components hold each file's URL (useFileUrl): those are never freed. */
const holders = new Map<string, number>();
/** Files refused for their size, with the limit then: asked again only with a higher one. */
const refused = new Map<string, number>();
const arrived = new Map<string, Signal<number>>();

/** The loads that run now: their limit, and what ends them. */
const runs = new Map<string, { max: number; stop(): void }>();

/** A load the person stopped: no failure, the file is only not here. */
export class LoadStopped extends Error {
  constructor() { super('The loading was stopped.'); this.name = 'LoadStopped'; }
}

/** Whether a load of any size runs that somebody asked for: a view opened again shows it instead of offering it anew. */
export const loadRuns = (fileId: string): boolean => (runs.get(fileId)?.max ?? 0) > PREVIEW_MAX;

/** Ends the running load of a file: every view that waits for it hears LoadStopped. A save of the same file goes on. */
export function stopLoad(fileId: string): void {
  runs.get(fileId)?.stop();
}

/** The share (0–1) of `fileId`'s running or last load that arrived. */
export function loadProgress(fileId: string): Signal<number> {
  let entry = arrived.get(fileId);
  if (!entry) arrived.set(fileId, (entry = signal(0)));
  return entry;
}

/** A draw of `fileId`: it becomes the most recent one. */
function touch(fileId: string): void {
  const entry = kept.get(fileId);
  if (entry) { kept.delete(fileId); kept.set(fileId, entry); }
}

/** Frees the least recently drawn previews nobody holds until the kept bytes fit (`keep`: the one just loaded stays). */
function trim(keep?: string): void {
  for (const [id, entry] of kept) {
    if (keptBytes <= previewLimit.bytes) return;
    if (holders.has(id) || id === keep) continue;
    kept.delete(id); keptBytes -= entry.bytes;
    loads.delete(id); urls.delete(id);
    URL.revokeObjectURL(entry.url);
  }
}

/** The one load of a stored file's object URL (shared by fileUrl and fileUrlReady; forgotten when it fails – but not a refusal for its size). */
function load(fileId: string, max = PREVIEW_MAX, read: typeof readBlob = readStored): Promise<string> {
  if ((refused.get(fileId) ?? max) < max) { refused.delete(fileId); loads.delete(fileId); urls.delete(fileId); }
  let pending = loads.get(fileId);
  if (!pending) {
    const share = loadProgress(fileId);
    share.value = 0;
    let over = false;
    const stopped = new Promise<never>((_, refuse) => {
      runs.set(fileId, { max, stop: () => { over = true; runs.delete(fileId); refuse(new LoadStopped()); } });
    });
    pending = Promise.race([read(fileId, max, (ratio) => { share.value = ratio; }, () => over), stopped]).then((blob) => {
      const url = URL.createObjectURL(blob);
      kept.set(fileId, { url, bytes: blob.size, blob }); keptBytes += blob.size;
      trim(fileId);
      return url;
    });
    loads.set(fileId, pending);
    // A load that ends (done, failed, stopped or refused) drops its progress entry; a done load drops its refusal too. A refusal
    // keeps only its limit (refused), which is what the next draw needs to know it is not asked again at that size.
    pending.then(() => { arrived.delete(fileId); runs.delete(fileId); refused.delete(fileId); }, (error: unknown) => {
      arrived.delete(fileId); runs.delete(fileId);
      if (error instanceof FileTooLarge) { refused.set(fileId, max); return; }
      loads.delete(fileId); urls.delete(fileId);
    });
  } else touch(fileId);
  return pending;
}

/** Object URL for a stored file (images, audio). Null until loaded or when unavailable. */
export function fileUrl(fileId: string): Signal<string | null> {
  let entry = urls.get(fileId);
  if (entry) { touch(fileId); return entry; }
  entry = signal<string | null>(null);
  urls.set(fileId, entry);
  const target = entry;
  load(fileId).then((url) => { target.value = url; }).catch(() => undefined);
  return target;
}

/** The bytes behind a loaded preview URL (the desktop page may not fetch its own blob: URLs – CSP connect-src): undefined until loaded or once freed. */
export function fileBlob(fileId: string): Blob | undefined {
  return kept.get(fileId)?.blob;
}

/** Keeps `fileId`'s preview from being freed until the returned release runs (a mounted component: useFileUrl). */
export function holdFileUrl(fileId: string): () => void {
  holders.set(fileId, (holders.get(fileId) ?? 0) + 1);
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    const left = (holders.get(fileId) ?? 1) - 1;
    if (left > 0) holders.set(fileId, left); else holders.delete(fileId);
    trim();
  };
}

/** A component's preview URL of a stored file (null until loaded, or for no id); while mounted the URL is never freed. */
export function useFileUrl(fileId: string | null | undefined): string | null {
  useEffect(() => (fileId ? holdFileUrl(fileId) : undefined), [fileId]);
  return fileId ? fileUrl(fileId).value : null;
}

/** Pictures whose load failed: the signal their avatars read, and when it was tried last. */
const missing = new Map<string, { target: Signal<string | null>; at: number }>();
/** A drawn picture that failed is asked for again after this long (and at once when the connection opens). */
const PICTURE_AGAIN_MS = 30_000;
let watching = false;

const readPicture = async (fileId: string, max: number, progress: (ratio: number) => void): Promise<Blob> =>
  (await keptPicture(fileId)) ?? readBlob(fileId, max, progress);

/** A profile picture's or logo's bytes: from this device, else from the PC and then kept here. */
export async function pictureBlob(fileId: string): Promise<Blob> {
  await load(fileId, PREVIEW_MAX, readPicture);
  const blob = kept.get(fileId)?.blob ?? await readPicture(fileId, PREVIEW_MAX, () => undefined);
  void keepPicture(fileId, blob);
  return blob;
}

function loadPicture(fileId: string, target: Signal<string | null>): void {
  missing.delete(fileId);
  urls.set(fileId, target);
  pictureBlob(fileId).then(() => load(fileId, PREVIEW_MAX, readPicture)).then((url) => { target.value = url; }, () => {
    missing.set(fileId, { target, at: Date.now() });
    if (watching) return;
    watching = true;
    rpc.onOpen(() => { for (const [id, entry] of [...missing]) if (holders.has(id)) loadPicture(id, entry.target); });
  });
}

/** Object URL of a profile picture or logo: null until it is here. */
export function pictureUrl(fileId: string): Signal<string | null> {
  const failed = missing.get(fileId);
  if (failed) {
    if (Date.now() - failed.at > PICTURE_AGAIN_MS) loadPicture(fileId, failed.target);
    return failed.target;
  }
  const entry = urls.get(fileId);
  if (entry) { touch(fileId); return entry; }
  const target = signal<string | null>(null);
  loadPicture(fileId, target);
  return target;
}

/** A component's picture URL (useFileUrl for profile pictures and logos). */
export function usePictureUrl(fileId: string | null | undefined): string | null {
  useEffect(() => (fileId ? holdFileUrl(fileId) : undefined), [fileId]);
  return fileId ? pictureUrl(fileId).value : null;
}

/** B-084: the same object URL, awaited – a first tap on a file whose preview has not loaded yet. Throws when unavailable. `max`: a load the person asked for. */
export function fileUrlReady(fileId: string, max?: number): Promise<string> {
  return load(fileId, max);
}

/** The object URL of a file this device already holds – in the page, picked on it, or kept on the phone –, else null: a PC is asked only when the kept bytes turn out to be lost. */
export async function heldFileUrl(fileId: string): Promise<string | null> {
  if (!kept.has(fileId) && !isLocalFile(fileId) && !(await holdsLate(fileId))) return null;
  return load(fileId).catch(() => null);
}
