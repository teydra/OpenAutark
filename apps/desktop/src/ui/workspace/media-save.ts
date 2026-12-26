// B-084 (decision 12) "Save to phone" / "Download" off the desktop (SaveButton.tsx): inside an app with its port the page
// fetches the bytes and hands them over, and the app writes them to the phone's Downloads; in a plain browser a file up to 25 MB goes through
// a blob: link, so the browser's download list never keeps the device token of the /files URL; otherwise, or when that
// fails, a same-origin link to the same route with `download=1` (runtime/http/files.ts answers `attachment` with the
// stored name), which the browser or the app's DownloadListener saves. The desktop's "Save" is files.open with reveal
// (MediaView), not here. identity-sync P8: a page inside a phone app has no file route – its bytes come over the link
// (lib/files.ts storedPieces: from the phone itself when it holds the file, else piece by piece, a lost connection loses
// nothing) and go to the app's Downloads through the
// port as they arrive, or, in a browser, through a blob: link. The link carries a file of any size; one over what the app
// takes (pwa/phone-download.ts appSaveMax) is refused in plain words with the way to get it (cantSave).
// Owns: that choice and the link. Never: builds a URL for anything but a stored blob (lib/media-stream.ts streamUrl).

import type { FileRef } from '../../shared/model/system.ts';
import { ANY_SIZE, overLimit, readStored, storedPieces } from '../lib/files.ts';
import { streamUrl } from '../lib/media-stream.ts';
import { isAndroidApp } from '../pwa/native.ts';
import { hasNativePort } from '../pwa/native-port.ts';
import { onPhoneLink } from '../pwa/phone-link.ts';
import { ANDROID_SAVE_MAX, appSaveMax, BROWSER_DOWNLOAD_MAX, saveToPhone, streamToPhone } from '../pwa/phone-download.ts';

export interface SaveDeps {
  url(fileId: string): string | null;
  /** P8: inside a phone app (the link only, no file route). */
  link(): boolean;
  /** The file's bytes over the link. */
  readLink(file: FileRef, progress?: (ratio: number) => void): Promise<Blob>;
  /** Over the link into the app's Downloads as the bytes arrive; false: the port did not take it. */
  linkToPhone(file: FileRef, progress?: (ratio: number) => void): Promise<boolean>;
  /** The most the app behind the port takes in one save. */
  appMax(): number;
  port(): boolean;
  /** False inside the Android app: its WebView saves no blob: download. */
  blobs(): boolean;
  fetchBlob(url: string): Promise<Blob>;
  toPhone(blob: Blob, name: string, fileId?: string): Promise<boolean>;
  follow(url: string, name: string): void;
  /** Saves fetched bytes through a blob: link. */
  saveBlob(blob: Blob, name: string): void;
}

/** The /files link of a stored file that the browser saves instead of showing (null where this page has no route). */
export function downloadUrl(fileId: string, url: (id: string) => string | null = streamUrl): string | null {
  const base = url(fileId);
  return base ? `${base}${base.includes('?') ? '&' : '?'}download=1` : null;
}

function followLink(url: string, name: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.rel = 'noopener';
  link.click();
}

/** Saves bytes the page holds through a blob: link. */
export function saveBlob(blob: Blob, name: string): void {
  const local = URL.createObjectURL(blob);
  followLink(local, name);
  setTimeout(() => URL.revokeObjectURL(local), 60_000); // armed by this save; the download has started by then
}

const PAGE: SaveDeps = {
  url: streamUrl,
  link: onPhoneLink,
  readLink: (file, progress) => readStored(file.id, ANY_SIZE, progress),
  linkToPhone: (file, progress) => streamToPhone(file.name, file.mime, (put) => storedPieces(file.id, appSaveMax(), (bytes, { size }) => put(bytes, size), progress), file.id),
  appMax: appSaveMax,
  port: hasNativePort,
  blobs: () => !isAndroidApp(),
  fetchBlob: async (url) => {
    const reply = await fetch(url);
    if (!reply.ok) throw new Error(reply.status === 404 ? 'This file is not here and its PC is not reachable right now.' : `The file could not be read (${reply.status}).`);
    return reply.blob();
  },
  toPhone: saveToPhone,
  follow: followLink,
  saveBlob,
};

/**
 * What keeps this page from saving `size` bytes: the limit of the app it runs in, and whether a newer app would take the file
 * (Android's takes ANDROID_SAVE_MAX); null when it can. A browser has no limit of ours.
 */
export function saveLimit(size: number, deps: Pick<SaveDeps, 'link' | 'port' | 'appMax'> = PAGE, android = isAndroidApp()): { max: number; update: boolean } | null {
  if (!deps.link() || !deps.port()) return null;
  const max = deps.appMax();
  return size <= max ? null : { max, update: android && size <= ANDROID_SAVE_MAX };
}

/** Why this page cannot save a file of `size` bytes, with the way to get it; '' when it can. */
export function cantSave(size: number, deps: Pick<SaveDeps, 'link' | 'port' | 'appMax'> = PAGE, android = isAndroidApp()): string {
  const over = saveLimit(size, deps, android);
  if (!over) return '';
  const way = over.update ? 'Update the Autark app, or open it on your PC.' : 'Open it on your PC, or ask for a smaller copy.';
  return `This file is too large to save to the phone: ${overLimit(size, over.max)}. ${way}`;
}

/** 'phone' = the app saved it, 'link' = handed to the browser's download; throws, in the person's words, when it cannot be saved. */
export async function saveFile(file: FileRef, deps: SaveDeps = PAGE, progress?: (ratio: number) => void): Promise<'phone' | 'link'> {
  if (deps.link()) {
    const no = cantSave(file.size, deps);
    if (no) throw new Error(no);
    if (deps.port() && await deps.linkToPhone(file, progress)) return 'phone';
    if (deps.blobs()) { deps.saveBlob(await deps.readLink(file, progress), file.name); return 'link'; }
    throw new Error("This file can't be saved here.");
  }
  const url = deps.url(file.id);
  if (!url) throw new Error("This file can't be saved here.");
  if (file.size <= BROWSER_DOWNLOAD_MAX && (deps.port() || deps.blobs())) {
    const blob = await deps.fetchBlob(url);
    if (deps.port() && await deps.toPhone(blob, file.name, file.id)) return 'phone';
    if (deps.blobs()) { deps.saveBlob(blob, file.name); return 'link'; }
  }
  deps.follow(downloadUrl(file.id, () => url) ?? url, file.name);
  return 'link';
}
