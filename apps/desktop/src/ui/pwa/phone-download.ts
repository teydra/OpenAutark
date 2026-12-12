// B-084 (decision 11) "Save to phone" inside the Android app: a WebView can't save a blob: download, so the page hands
// the bytes to the app over the native port (native-port.ts) as `download {name, mime, data, seq, last}` messages of
// 512 KB each (base64); the app (PhoneDownloads.java) writes them to Downloads and says "Saved to Downloads: <name>".
// How much it takes the app says itself ('status' saveMax, 08.12.2026); one that does not takes PHONE_DOWNLOAD_MAX.
// One file at a time: a second save waits for the first, so the app never sees two files' chunks interleaved.
// identity-sync P8: a stored file of the company the page reads over the link itself, piece by piece – a lost connection
// loses nothing (lib/files.ts piecesOverLink) – and hands each piece on as it arrives (streamToPhone), so the page never
// holds the whole file; the app fetches nothing of its own.
// Owns: the message and the chunking. Never: decides where the file lands (the app does), downloads anything outside the app.

import { PHONE_FILE_MAX, toBase64 } from '../lib/files.ts';
import { hasNativePort, nativeValue, onNative, sendNative } from './native-port.ts';

export const CHUNK_BYTES = 512 * 1024;
/** What an app that names no limit takes in one save (Android up to 0.3.38, the iPhone app). */
export const PHONE_DOWNLOAD_MAX = 25 * 1024 * 1024;
/** The most a browser page holds in memory for a download before it follows the file's link instead. */
export const BROWSER_DOWNLOAD_MAX = 25 * 1024 * 1024;

/** The most this app takes in one save: what it says, never more than a phone takes over its link. */
export function appSaveMax(): number {
  const said = nativeValue('saveMax');
  return typeof said === 'number' && said > 0 ? Math.min(said, PHONE_FILE_MAX) : PHONE_DOWNLOAD_MAX;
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

/** A file name without folders, at most 120 characters ("download" when nothing is left). */
export function safeName(name: string): string {
  const base = (name.split(/[\\/]/).pop() ?? '').replace(/[\u0000-\u001f<>:"|?*]/g, '').trim();
  return base.slice(-120) || 'download';
}

let queue: Promise<unknown> = Promise.resolve();

/** One file at a time: `run` starts when the save before it ended. */
function queued(run: () => Promise<boolean>): Promise<boolean> {
  const result = queue.then(run);
  queue = result.catch(() => undefined); // the queue itself never rejects
  return result;
}

/** Takes a file's next bytes and sends them on in the app's chunks; `size` is the whole file's. False: the port is gone. */
export type PhonePut = (bytes: Uint8Array, size: number) => boolean;

function sender(name: string, mime: string): PhonePut {
  let seq = 0;
  let sent = 0;
  return (bytes, size) => {
    let at = 0;
    do {
      const part = bytes.subarray(at, at + CHUNK_BYTES);
      at += part.length; sent += part.length;
      if (!sendNative({ t: 'download', name: safeName(name), mime: mime || 'application/octet-stream', data: toBase64(part), seq: seq++, last: sent >= size })) return false;
    } while (at < bytes.length);
    return true;
  };
}

/**
 * Saves a file into the phone's Downloads while it arrives: `read` hands its bytes to `put` in order. False outside the
 * app or when the port went away midway; what `read` throws (the link lost, a file over the limit) is thrown on.
 */
export function streamToPhone(name: string, mime: string, read: (put: PhonePut) => Promise<void>): Promise<boolean> {
  if (!hasNativePort()) return Promise.resolve(false);
  return queued(async () => {
    const send = sender(name, mime);
    let taken = true;
    await read((bytes, size) => (taken &&= send(bytes, size)));
    return taken;
  });
}

/** Saves bytes the page already holds into the phone's Downloads; false outside the Android app, for a file over the
 *  app's limit, or when the port went away midway (the caller then downloads as a browser would). */
export function saveToPhone(blob: Blob, name: string): Promise<boolean> {
  if (!hasNativePort() || blob.size > appSaveMax()) return Promise.resolve(false);
  return streamToPhone(name, blob.type, async (put) => {
    const count = Math.max(1, Math.ceil(blob.size / CHUNK_BYTES));
    for (let at = 0; at < count; at++) {
      if (!put(new Uint8Array(await blob.slice(at * CHUNK_BYTES, (at + 1) * CHUNK_BYTES).arrayBuffer()), blob.size)) return;
    }
  }).catch(() => false);
}
