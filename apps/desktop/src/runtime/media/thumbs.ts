// R41 (the Media list shows what a file is, not only an icon and a name): small thumbnails of stored images and a poster frame
// of stored videos, made on request (media.thumb – the list asks only for the rows it shows), one at a time, by the host's hidden
// media analyzer window (host.media.image ≤ THUMB_PX, host.media.keyframes: one frame ≤ THUMB_PX – never on a UI thread, never
// here), and kept in <data>/media-thumbs/<fileId>.jpg|png: a file id is its content's sha256, so a kept thumbnail never goes
// stale. A file the analyzer cannot read for good (bad_request: HEIC, too large …) is kept as <fileId>.none and not asked
// again; a busy, slow or missing one is tried again after RETRY_SOON_MS, anything else after RETRY_LATER_MS. A host without
// windows (headless) makes none – the list keeps its icons. A video with a light preview copy is read from the copy.
// A deleted file's thumbnail goes with it (forget); the first ask of a session sweeps out those of files the blob store's
// own clean-up removed (sweep).
// Owns: the thumbnail cache, its queue, forget() and sweep(). Never: decodes or scales an image itself, makes a thumbnail nobody asked
// for, or runs two analyzer jobs at once (agents' jobs share the analyzer's one queue).

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync, renameSync } from 'node:fs';
import path from 'node:path';
import { WorkforceError } from '../../shared/errors.ts';
import type { MediaInfo, MediaThumb } from '../../shared/model/media.ts';
import type { RuntimeServices } from '../contracts.ts';

export const THUMBS_DIR = 'media-thumbs';
/** The longest edge of a thumbnail: the list's 40 px cell at up to 4× screen density. */
export const THUMB_PX = 160;
/** A thumbnail's byte limit (a PNG past it becomes a JPEG in the analyzer page). */
export const THUMB_BYTES = 48_000;
/** After a busy analyzer, a timeout or a blob that is not here yet. */
export const RETRY_SOON_MS = 60_000;
/** After any other failure (a video the window cannot read, the app closing). */
export const RETRY_LATER_MS = 30 * 60_000;
/** The first ask of a session sweeps the folder this long after (sweep). */
export const SWEEP_AFTER_MS = 30_000;
const FILE_ID = /^[a-f0-9]{64}$/;
const KEPT = /^([a-f0-9]{64})\.(?:jpg|png|none)$/;
const SOON = new Set(['conflict', 'timeout', 'not_found']);

export interface MediaThumbsDeps {
  services: () => RuntimeServices;
  /** The media row of a stored file (MediaService.get). */
  get: (fileId: string) => MediaInfo | undefined;
  now?: () => number;
}

export class MediaThumbs {
  private readonly deps: MediaThumbsDeps;
  private readonly flights = new Map<string, Promise<MediaThumb | null>>();
  private readonly misses = new Map<string, number>(); // file id → when it may be tried again
  private chain: Promise<unknown> = Promise.resolve();
  private swept = false;

  constructor(deps: MediaThumbsDeps) { this.deps = deps; }

  private dir(): string {
    return path.join(this.deps.services().paths.data, THUMBS_DIR);
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  /** The thumbnail of a stored image or video, made once and kept; null when it has none (yet). */
  thumb(fileId: string): Promise<MediaThumb | null> {
    if (!FILE_ID.test(fileId)) return Promise.reject(new WorkforceError('bad_request', 'Invalid file id.'));
    if (!this.swept) { this.swept = true; setTimeout(() => this.sweep(), SWEEP_AFTER_MS).unref?.(); }
    const kept = this.kept(fileId);
    if (kept !== undefined) return Promise.resolve(kept);
    if ((this.misses.get(fileId) ?? 0) > this.now()) return Promise.resolve(null);
    let flight = this.flights.get(fileId);
    if (!flight) {
      flight = this.queued(() => this.make(fileId)).finally(() => this.flights.delete(fileId));
      this.flights.set(fileId, flight);
    }
    return flight;
  }

  /** Removes a file's kept thumbnail (the file was deleted); never fails the delete – a left-over goes in the next sweep. */
  forget(fileId: string): void {
    if (!FILE_ID.test(fileId)) return;
    this.misses.delete(fileId);
    try {
      const dir = this.dir();
      for (const ext of ['jpg', 'png', 'none']) rmSync(path.join(dir, `${fileId}.${ext}`), { force: true });
    } catch { /* no data folder (tests) or a locked file: the sweep takes it */ }
  }

  /** Removes the thumbnails of files the store no longer has (its own clean-up removed them) and left-over temp files. */
  sweep(): number {
    let removed = 0;
    try {
      const dir = this.dir();
      const files = this.deps.services().files;
      for (const name of readdirSync(dir)) {
        const id = KEPT.exec(name)?.[1];
        if (id && files.get(id)) continue;
        rmSync(path.join(dir, name), { force: true });
        removed++;
      }
    } catch { /* no folder yet, or the store is closing: next session */ }
    return removed;
  }

  /** What the cache holds: a thumbnail, null (none for good) or undefined (not made yet). */
  private kept(fileId: string): MediaThumb | null | undefined {
    const dir = this.dir();
    for (const [ext, mime] of [['jpg', 'image/jpeg'], ['png', 'image/png']] as const) {
      try { return { mime, dataBase64: readFileSync(path.join(dir, `${fileId}.${ext}`)).toString('base64') }; } catch { /* not this one */ }
    }
    return existsSync(path.join(dir, `${fileId}.none`)) ? null : undefined;
  }

  /** One analyzer job at a time, in the order asked. */
  private queued<T>(job: () => Promise<T>): Promise<T> {
    const run = this.chain.then(job, job);
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async make(fileId: string): Promise<MediaThumb | null> {
    const kept = this.kept(fileId); // made while this waited in the queue
    if (kept !== undefined) return kept;
    const info = this.deps.get(fileId);
    const media = this.deps.services().host?.media;
    if (!info || (info.kind !== 'image' && info.kind !== 'video')) return null;
    try {
      if (info.kind === 'image') {
        if (!media?.image) return null; // a host without windows: the list keeps its icon
        const image = await media.image({ fileId, mime: info.mime, maxPx: THUMB_PX, maxBytes: THUMB_BYTES });
        return this.keep(fileId, { mime: image.mime, data: image.data });
      }
      if (typeof media?.keyframes !== 'function') return null;
      const source = info.previewFileId ?? fileId; // the light copy decodes faster
      const frames = await media.keyframes({ fileId: source, ...(info.previewFileId ? {} : { mime: info.mime }), frames: 1, edge: THUMB_PX });
      const frame = frames.frames[0];
      if (!frame) { this.keepNone(fileId); return null; }
      return this.keep(fileId, { mime: 'image/jpeg', data: frame.data });
    } catch (error) {
      const code = error instanceof WorkforceError ? error.code : '';
      if (code === 'bad_request') this.keepNone(fileId);
      else this.misses.set(fileId, this.now() + (SOON.has(code) ? RETRY_SOON_MS : RETRY_LATER_MS));
      return null;
    }
  }

  private keep(fileId: string, image: { mime: string; data: Uint8Array }): MediaThumb | null {
    if (image.mime !== 'image/jpeg' && image.mime !== 'image/png') { this.keepNone(fileId); return null; }
    const thumb: MediaThumb = { mime: image.mime, dataBase64: Buffer.from(image.data).toString('base64') };
    this.write(`${fileId}.${image.mime === 'image/png' ? 'png' : 'jpg'}`, Buffer.from(image.data));
    return thumb;
  }

  private keepNone(fileId: string): void {
    this.write(`${fileId}.none`, Buffer.alloc(0));
  }

  /** Written whole or not at all (a temp file renamed); a full disk only costs the cache. */
  private write(name: string, bytes: Buffer): void {
    try {
      const dir = this.dir();
      mkdirSync(dir, { recursive: true });
      const temp = path.join(dir, `.${name}.${process.pid}.tmp`);
      writeFileSync(temp, bytes);
      renameSync(temp, path.join(dir, name));
    } catch (error) {
      try { this.deps.services().log.warn('media thumbnail not kept', { name, error: String(error) }); } catch { /* never throw from here */ }
    }
  }
}
