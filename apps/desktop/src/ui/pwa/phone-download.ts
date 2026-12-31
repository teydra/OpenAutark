// B-084 (decision 11) "Save to phone" inside the Android app: a WebView can't save a blob: download, so the page hands
// the bytes to the app over the native port (native-port.ts) as `download {name, mime, data, seq, last}` messages of
// 512 KB each (base64); the app (PhoneDownloads.java) writes them to Downloads and says "Saved to Downloads: <name>".
// How much it takes the app says itself ('status' saveMax, 08.12.2026); one that does not takes PHONE_DOWNLOAD_MAX.
// One file at a time: a second save waits for the first, so the app never sees two files' chunks interleaved.
// identity-sync P8: a stored file of the company the page reads over the link itself, piece by piece – a lost connection
// loses nothing (lib/file-link.ts piecesOverLink) – and hands each piece on as it arrives (streamToPhone), so the page never
// holds the whole file; the app fetches nothing of its own.
// 18.12.2026 (a saved file had no way to open it): a stored file's chunks carry its id as `file`; an app that can open what
// it saved says it back in 'saved' {name, file}, and `open {file}` is answered `opened {file}` or `{file, error, gone?}`.
// `open {file, share: true}` opens the share sheet with it, where 'status' says share:true.
// An older app names no `file`: nothing offers Open (openable stays empty).
// Owns: the message and the chunking, and which files the app can open. Never: decides where the file lands (the app does), downloads anything outside the app.

import { signal } from '@preact/signals';
import { toBase64 } from '../lib/files.ts';
import { askNative, hasNativePort, nativeValue, onNative, sendNative } from './native-port.ts';
import { serialQueue } from '../../shared/serial.ts';

export const CHUNK_BYTES = 512 * 1024;
/** What an app that names no limit takes in one save (Android up to 0.3.38, the iPhone app). */
export const PHONE_DOWNLOAD_MAX = 25 * 1024 * 1024;
/** What Android's newest app takes in one save (PhoneDownloads.LIMIT): over it no update helps. */
export const ANDROID_SAVE_MAX = 4 * 1024 ** 3;
/** The most a browser page holds in memory for a download before it follows the file's link instead. */
export const BROWSER_DOWNLOAD_MAX = 25 * 1024 * 1024;

/** The most this app takes in one save: what it says. */
export function appSaveMax(): number {
  const said = nativeValue('saveMax');
  return typeof said === 'number' && said > 0 ? said : PHONE_DOWNLOAD_MAX;
}

/**
 * Calls `done` once the app says it wrote the file `name` into Downloads ({t:'saved'}; sent bytes alone are no proof –
 * the app's disk can still refuse them). Returns the unsubscribe. An app before Android 10 may number the name in front.
 */
export function onSaved(name: string, done: () => void): () => void {
  const want = safeName(name);
  const off = onNative('saved', (msg) => {
    if (typeof msg.name !== 'string' || (msg.name !== want && msg.name.replace(/^\d+-/, '') !== want)) return;
    off();
    done();
  });
  return off;
}

/** The stored files (ids) this page saved that the app can open from the phone's Downloads. */
export const openable = signal<ReadonlySet<string>>(new Set());
const setOpenable = (file: string, on: boolean): void => {
  const next = new Set(openable.peek());
  if (on) next.add(file); else next.delete(file);
  openable.value = next;
};

/** How long the app may take to say whether the file opened; no answer is no error (the other app may be in front by then). */
const OPEN_WAIT_MS = 10_000;

/** How long the app may take to write a file it has all bytes of. */
const SAVE_WAIT_MS = 60_000;

/** `done` once the app wrote the stored file `file`; it fails when the app says nothing for a minute. */
export function onSavedFile(file: string): { done: Promise<void>; stop: () => void } {
  let stop = () => undefined as void;
  const done = new Promise<void>((resolve, reject) => {
    const off = openable.subscribe((now) => { if (now.has(file)) resolve(); });
    const timer = setTimeout(() => reject(new Error('The file was not saved to your phone.')), SAVE_WAIT_MS);
    stop = () => { off(); clearTimeout(timer); };
  });
  done.catch(() => undefined); // the caller may have failed before it waits
  return { done, stop: () => stop() };
}

/** Opens a saved file in an app of the phone, or with `share` its share sheet; throws the app's plain reason. A file no longer in Downloads can be saved again. */
export async function openSaved(file: string, share = false): Promise<void> {
  if (!hasNativePort()) throw new Error('Open it from Downloads on your phone.');
  const failed = await askNative<{ error: string; gone: boolean } | null>('opened', { t: 'open', file, ...(share ? { share } : {}) }, OPEN_WAIT_MS, null, (msg) =>
    msg.file !== file ? undefined : typeof msg.error === 'string' ? { error: msg.error, gone: msg.gone === true } : null);
  if (!failed) return;
  if (failed.gone) setOpenable(file, false);
  throw new Error(failed.error);
}

/** A file name without folders, at most 120 characters ("download" when nothing is left). */
export function safeName(name: string): string {
  const base = (name.split(/[\\/]/).pop() ?? '').replace(/[\u0000-\u001f<>:"|?*]/g, '').trim();
  return base.slice(-120) || 'download';
}

/** One file at a time: a save starts when the one before it ended. */
const queued = serialQueue();

/** Takes a file's next bytes and sends them on in the app's chunks; `size` is the whole file's. False: the port is gone. */
export type PhonePut = (bytes: Uint8Array, size: number) => boolean;

function sender(name: string, mime: string, file?: string): PhonePut {
  let seq = 0;
  let sent = 0;
  return (bytes, size) => {
    let at = 0;
    do {
      const part = bytes.subarray(at, at + CHUNK_BYTES);
      at += part.length; sent += part.length;
      if (!sendNative({ t: 'download', name: safeName(name), mime: mime || 'application/octet-stream', data: toBase64(part), seq: seq++, last: sent >= size, ...(file ? { file } : {}) })) return false;
    } while (at < bytes.length);
    return true;
  };
}

/**
 * Saves a file into the phone's Downloads while it arrives: `read` hands its bytes to `put` in order. False outside the
 * app or when the port went away midway; what `read` throws (the link lost, a file over the limit) is thrown on.
 * `file`: the stored file's id, so it can be opened once it is saved (openable).
 */
export function streamToPhone(name: string, mime: string, read: (put: PhonePut) => Promise<void>, file?: string): Promise<boolean> {
  if (!hasNativePort()) return Promise.resolve(false);
  return queued(async () => {
    const send = sender(name, mime, file);
    if (file) { const off = onNative('saved', (msg) => { if (msg.file === file) { off(); setOpenable(file, true); } }); }
    let taken = true;
    await read((bytes, size) => (taken &&= send(bytes, size)));
    return taken;
  });
}

/** Saves bytes the page already holds into the phone's Downloads; false outside the Android app, for a file over the
 *  app's limit, or when the port went away midway (the caller then downloads as a browser would). */
export function saveToPhone(blob: Blob, name: string, file?: string): Promise<boolean> {
  if (!hasNativePort() || blob.size > appSaveMax()) return Promise.resolve(false);
  return streamToPhone(name, blob.type, async (put) => {
    const count = Math.max(1, Math.ceil(blob.size / CHUNK_BYTES));
    for (let at = 0; at < count; at++) {
      if (!put(new Uint8Array(await blob.slice(at * CHUNK_BYTES, (at + 1) * CHUNK_BYTES).arrayBuffer()), blob.size)) return;
    }
  }, file).catch(() => false);
}
