// File helpers for the UI: upload browser File/Blob objects to the blob store (inline for
// small files, in ≤ 4 MB chunks above that – the PWA's /ws frame limit is 6 MB) and turn stored
// file ids into object URLs for previews/avatars (cached; by itself a page loads at most PREVIEW_MAX – identity-sync P8: on
// a phone's link read in 1 MiB pieces, files.piece; past PREVIEW_KEEP bytes the least recently
// drawn go first – never one a mounted component holds through useFileUrl – and load again when drawn). 08.12.2026: a
// phone has no streaming route, so a bigger video, recording or picture (a 39 s 1080×1920 export, its light copy 12 MB)
// is loaded when the person asks for it, up to PHONE_FILE_MAX (blocks/ui/media-link.tsx).
// 22.12.2026: profile pictures and logos (pictureUrl) come from this device first (pwa/kept-pictures.ts); one that did not
// load is asked for again when the connection opens.
// 24.12.2026: in a phone app what was loaded or sent once is kept there (pwa/kept-files.ts) and read from there first, also
// without a connection; two that ask for the same file at once share one load.
// F-52 (wave 2): on a person's device a file for a chat goes up chunked with that chat's id – people
// upload only into their own chats (runtime/people/uploads.ts); the owner's uploads are unchanged.
// Owns: base64 encoding, the inline/chunked choice, the preview URL cache, the size limits of reading a stored file.
// Never: keeps file bytes in signals, or holds more than one chunk of a large file in memory.

import { iosStoreTextOnly, isAudioUpload } from './store-text-only.ts';
import { signal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import type { Signal } from '@preact/signals';
import type { ParamsOf, ResultOf } from '../../shared/api/methods.ts';
import type { Attachment } from '../../shared/model/chat.ts';
import type { FileRef } from '../../shared/model/system.ts';
import { newId } from '../../shared/ids.ts';
import { againIn, PACE } from '../../shared/flow/again.ts';
import { isPersonSession } from './people.ts';
import { fileSize } from './format.ts';
import { rpc, RpcError } from './rpc.ts';
import { onPhoneLink } from '../pwa/phone-link.ts';
import { keepPicture, keptPicture } from '../pwa/kept-pictures.ts';
import { dropFiles, filesReady, holdsLate, keepFile, KEPT_FILE_MAX, keptFile, keptFor, keptRef, rememberRef } from '../pwa/kept-files.ts';

export const MAX_FILE_BYTES = 20 * 1024 * 1024; // per file (concept: 20 MB)
/** Chunk size of files.uploadChunk (4 MB raw ≈ 5.6 MB base64, below the 6 MB frame limit). */
export const CHUNK_BYTES = 4 * 1024 * 1024;

type UploadMethod = 'files.upload' | 'files.uploadChunk';
/** The RPC surface uploads need (rpc by default, a fake in tests). */
export interface UploadRpc {
  call<M extends UploadMethod>(method: M, params: ParamsOf<M>): Promise<ResultOf<M>>;
}

/** An upload that can never work as it is (too big, no audio in this app, it ended without a file): a send that waits on it gives its text back (ui/chat/pending-sends.ts refusal). */
export class UploadRefused extends Error {
  constructor(message: string) { super(message); this.name = 'UploadRefused'; }
}

/** Base64 of bytes, built in slices (one String.fromCharCode call per 32 KB). */
export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/**
 * Uploads a blob in chunks of `chunk` bytes (`files.uploadChunk`; ≤ 4 MB).
 * Only one chunk is held in memory at a time, so long recordings never sit in RAM twice.
 * `onProgress` gets 0..1.
 */
export async function uploadBlob(blob: Blob, name: string, onProgress?: (ratio: number) => void, via: UploadRpc = rpc, chunk = CHUNK_BYTES, conversationId?: string): Promise<FileRef> {
  if (iosStoreTextOnly() && isAudioUpload(blob.type, name)) throw new UploadRefused('Audio uploads are unavailable in this app.');
  const uploadId = newId('up');
  const mime = blob.type || undefined;
  const count = Math.max(1, Math.ceil(blob.size / chunk));
  for (let index = 0; index < count; index++) {
    const part = new Uint8Array(await blob.slice(index * chunk, (index + 1) * chunk).arrayBuffer());
    const final = index === count - 1;
    const result = await via.call('files.uploadChunk', { uploadId, index, dataBase64: toBase64(part), final, name, mime, ...(conversationId ? { conversationId } : {}) });
    onProgress?.((index + 1) / count);
    if (final) {
      if (!result.file) throw new UploadRefused('Upload did not finish.');
      return keepSent(result.file, blob, via);
    }
  }
  throw new UploadRefused('Upload did not finish.');
}

/** Where an upload goes: the chat it is for (a person's device sends it with the upload). */
export interface UploadTarget { conversationId?: string }

/** Uploads one file (≤ 20 MB): one frame up to `chunk` bytes (4 MB), chunked above; a person's file for a chat always chunked with its id. */
export async function uploadRef(file: File | Blob, name?: string, via: UploadRpc = rpc, chunk = CHUNK_BYTES, target?: UploadTarget): Promise<FileRef> {
  if (file.size > MAX_FILE_BYTES) throw new UploadRefused(`${name ?? (file as File).name ?? 'File'} is larger than 20 MB.`);
  const fileName = name ?? (file as File).name ?? 'file';
  if (iosStoreTextOnly() && isAudioUpload(file.type, fileName)) throw new UploadRefused('Audio uploads are unavailable in this app.');
  const forChat = target?.conversationId && isPersonSession() ? target.conversationId : undefined;
  if (forChat || file.size > chunk) return uploadBlob(file, fileName, undefined, via, chunk, forChat);
  return keepSent(await via.call('files.upload', { name: fileName, mime: file.type || undefined, dataBase64: toBase64(new Uint8Array(await file.arrayBuffer())) }), file, via);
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
  return toAttachment(await uploadRef(file, name, rpc, CHUNK_BYTES, target));
}

const urls = new Map<string, Signal<string | null>>();
/** The most of a stored file a page loads by itself (a preview, a player, a picture). */
export const PREVIEW_MAX = 8 * 1024 * 1024;
/**
 * The most a phone takes over its link, to play or to save. Through the meeting server it is a third more on the wire
 * (base64) out of the 256 MiB a PC gets there per day (runtime/devices/rendezvous/phone-traffic.ts RELAY_DAY_BUDGET).
 */
export const PHONE_FILE_MAX = 100 * 1024 * 1024;

/** Bytes as whole megabytes, the number a size limit is named with. */
export function megabytes(bytes: number): number {
  return Math.round(bytes / (1024 * 1024));
}

/** "25.5 MB, over the 25 MB limit" – the words every refusal for size uses. */
export function overLimit(size: number, max: number): string {
  return `${fileSize(size)}, over the ${megabytes(max)} MB limit`;
}

/**
 * 7-8.1 (a 25 MB and a 123 MB clip in a test chat showed as bare chips): why a picture or recording shows as a chip
 * instead of itself – its size over the preview limit, or its bytes not on this device. A click still opens it.
 */
export function notShownWhy(size: number, error?: unknown, max = PREVIEW_MAX): string {
  if (error instanceof FileTooLarge || size > max) return `Too large to show here (${overLimit(size, max)}) – click to open`;
  return 'Not loaded on this device – click to open';
}

/** A read refused for the file's size: asking again changes nothing. */
export class FileTooLarge extends Error {
  constructor(size: number, max: number) {
    super(`This file is ${overLimit(size, max)}.`);
    this.name = 'FileTooLarge';
  }
}

/** Preview bytes the page keeps at most; past it the least recently drawn files that no mounted component holds go (their next draw loads them again). */
export const PREVIEW_KEEP = 48 * 1024 * 1024;
/** The cap trim() uses (PREVIEW_KEEP; a test sets a small one). */
export const previewLimit = { bytes: PREVIEW_KEEP };

/** A read over the link with no new byte for this long ends (the connection to the company's devices is lost). */
export const GIVE_UP_MS = 120_000;
type PieceRpc = { call(method: 'files.piece', params: ParamsOf<'files.piece'>): Promise<ResultOf<'files.piece'>> };
/** What a read over the link waits with (tests give their own clock). `enough`: the file came another way, no further piece is asked for. */
export interface PieceDeps { rpc: PieceRpc; wait(ms: number): Promise<void>; now(): number; enough?: () => boolean }
/** The wait between two tries. The connection's return ends it: a file someone waits for does not come up to 30 s after it (24.12.2026). */
const pause = (ms: number) => new Promise<void>((done) => {
  const go = () => { clearTimeout(timer); off(); done(); };
  const off = rpc.onOpen(go);
  const timer = setTimeout(go, ms);
});
const PIECES: PieceDeps = { rpc, wait: pause, now: () => Date.now() };
/** A refusal that asking again would not change (the file is not there, or not for this person). */
export const settled = (error: unknown): boolean => ['not_found', 'forbidden', 'bad_request'].includes(String((error as { code?: unknown })?.code));

/**
 * identity-sync P8: on a phone's link a stored file comes in pieces of at most 1 MiB (one frame each, files.piece), up to
 * `max` bytes, each handed to `take` as it arrives (false: no more wanted). A lost connection does not lose it (main
 * 1.12.2026, an 8 MiB attachment that never arrived): a piece that fails is asked for again at its offset after the one
 * waiting rule's link pace, what arrived stays, and only no new byte for GIVE_UP_MS – or a refusal – ends it. `progress`
 * hears the share that arrived.
 */
export async function piecesOverLink(fileId: string, max: number, take: (bytes: Uint8Array<ArrayBuffer>, file: { mime: string; size: number }) => boolean | void,
  progress?: (ratio: number) => void, deps: PieceDeps = PIECES): Promise<void> {
  let tries = 0;
  let moved = deps.now();
  for (let offset = 0; ;) {
    if (deps.enough?.()) throw new Error('The file came another way.');
    let piece: ResultOf<'files.piece'>;
    try {
      piece = await deps.rpc.call('files.piece', { id: fileId, offset });
    } catch (error) {
      if (settled(error) || deps.now() - moved >= GIVE_UP_MS) throw error;
      await deps.wait(againIn(++tries, PACE.link));
      continue;
    }
    if (piece.size > max) throw new FileTooLarge(piece.size, max);
    const binary = atob(piece.data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    offset += bytes.length;
    if (!bytes.length && offset < piece.size) throw new Error('The file ended early.');
    tries = 0; moved = deps.now();
    if (take(bytes, piece) === false) return;
    progress?.(piece.size ? Math.min(1, offset / piece.size) : 1);
    if (offset >= piece.size) return;
  }
}

/** The whole file over the link as one Blob (each piece becomes a Blob at once, so the script's own memory holds one piece). */
export async function readOverLink(fileId: string, max: number, progress?: (ratio: number) => void, deps: PieceDeps = PIECES): Promise<Blob> {
  const parts: Blob[] = [];
  let mime = '';
  await piecesOverLink(fileId, max, (bytes, file) => { parts.push(new Blob([bytes])); mime = file.mime; }, progress, deps);
  return new Blob(parts, { type: mime });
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

/** The reads over a phone's link that run now, by file and limit: a chat that draws a picture while its line fetches it asks once. */
const reads = new Map<string, { blob: Promise<Blob>; hear: Set<(ratio: number) => void> }>();

/**
 * A stored file's bytes: in a phone app from the phone when it holds them (whatever their size: they cost nothing there),
 * else from a PC and then kept – after they were handed out, so a full or failing storage never keeps a file from being shown.
 * A phone whose storage is slow asks the PC and goes on listening to the storage: the first of the two has the file, so a kept
 * one shows without a connection all the same.
 */
export async function readStored(fileId: string, max: number, progress: (ratio: number) => void = () => undefined): Promise<Blob> {
  if (!onPhoneLink()) return readBlob(fileId, max, progress);
  let slow: Blob | undefined;
  let came: (blob: Blob) => void = () => undefined;
  const late = new Promise<Blob>((resolve) => { came = resolve; });
  const held = await keptFile(fileId, (blob) => { slow = blob; came(blob); });
  if (held) return held;
  const key = `${fileId}:${max}`;
  let running = reads.get(key);
  if (!running) {
    const hear = new Set<(ratio: number) => void>();
    const linked = readBlob(fileId, max, (ratio) => { for (const one of hear) one(ratio); }, () => slow !== undefined);
    running = { hear, blob: Promise.race([late, linked]).finally(() => { reads.delete(key); }) };
    reads.set(key, running);
    running.blob.then((blob) => keepFile(fileId, blob), () => undefined);
  }
  running.hear.add(progress);
  return running.blob;
}

const KEPT_PIECE = 1024 * 1024;
/**
 * A stored file piece by piece, to save it: from this phone when it holds the file, else over the link and then kept, so it
 * saves again without a connection.
 */
export async function storedPieces(fileId: string, max: number, take: (bytes: Uint8Array<ArrayBuffer>, file: { mime: string; size: number }) => boolean | void, progress?: (ratio: number) => void): Promise<void> {
  const held = await keptFile(fileId);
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
 * the two answers, as in readStored.
 */
export async function fileFacts(fileId: string): Promise<FileRef> {
  const ask = () => rpc.call('files.get', { id: fileId }).then((ref) => { rememberRef(ref); return ref; }, (error: unknown) => {
    if (settled(error)) void dropFiles(keptFor(fileId));
    throw error;
  });
  let came: (ref: FileRef) => void = () => undefined;
  const late = new Promise<FileRef>((resolve) => { came = resolve; });
  const held = await keptRef(fileId, came);
  if (!held) return Promise.race([late, ask()]);
  if (rpc.status.peek() === 'open') ask().catch(() => undefined);
  return held;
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
    pending = read(fileId, max, (ratio) => { share.value = ratio; }).then((blob) => {
      const url = URL.createObjectURL(blob);
      kept.set(fileId, { url, bytes: blob.size, blob }); keptBytes += blob.size;
      trim(fileId);
      return url;
    });
    loads.set(fileId, pending);
    // A load that ends (done, failed or refused) drops its progress entry; a done load drops its refusal too. A refusal
    // keeps only its limit (refused), which is what the next draw needs to know it is not asked again at that size.
    pending.then(() => { arrived.delete(fileId); refused.delete(fileId); }, (error: unknown) => {
      arrived.delete(fileId);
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

/** The object URL of a file this device already holds – in the page, or on the phone –, else null: a PC is asked only when the kept bytes turn out to be lost. */
export async function heldFileUrl(fileId: string): Promise<string | null> {
  if (!kept.has(fileId) && !(await holdsLate(fileId))) return null;
  return load(fileId).catch(() => null);
}
