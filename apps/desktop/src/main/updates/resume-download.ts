// A download of the update that goes on where it broke off. electron-updater starts every full download from zero and keeps
// nothing of a broken one, so one drop of the line near the end cost the whole file again (and again). Here the bytes go
// into a part file named after the file's SHA-512, beside the updater's own folder; the next try asks only for the rest
// (HTTP Range) and the whole file is checked before the updater gets it. An app that quits ends its download (cancelDownload),
// so the next company on this PC is the only one that writes to the part.
// Owns: the part file, the Range request, the check, and the updater's own folder for a finished download. Never: when to
// download or to try again (update-service.ts), the block-wise download of a changed installer (the library's, tried first).

import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { lstat, mkdir, readdir, readFile, rename, rm, rmdir, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/** No byte for this long: the try ends and the next one goes on from here. */
export const STALL_MS = 60_000;
/** Where this app's finished download lies. Not `pending`: up to 0.3.67 every company emptied that folder for itself. */
const FINISHED_DIR = 'ready';
const PART_DIR = 'part';
/** A finished download nobody installs any more goes once it is this old: what an older version left in `pending`, and this
 * app's own after its install. */
const LEFTOVER_MS = 24 * 60 * 60_000;

export type Fetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal; cache: 'no-store' }) => Promise<Response>;

interface DownloadOptions {
  headers?: Record<string, string> | null;
  sha512?: string | null;
  onProgress?(progress: { total: number; delta: number; transferred: number; percent: number; bytesPerSecond: number }): void;
  cancellationToken?: { onCancel?(run: () => void): void };
}
type Download = (url: URL, destination: string, options: DownloadOptions) => Promise<string>;
interface DownloadHelper { cacheDir: string; cacheDirForPendingUpdate: string }
/** electron-updater's CancellationToken class. */
export type Cancellation = new () => { cancel(): void };
/** The parts of electron-updater this file steps into (6.8.9; update-download.test.ts runs them for real). */
export interface ResumableUpdater {
  httpExecutor: { download: Download };
  getOrCreateDownloadHelper(): Promise<DownloadHelper>;
  downloadUpdate(token?: object): Promise<unknown>;
  cancelDownload?(): void;
  on(event: string, listener: () => void): unknown;
}

const sizeOf = (file: string) => stat(file).then((found) => found.size, () => 0);

async function sha512(file: string): Promise<string> {
  const hash = createHash('sha512');
  await pipeline(createReadStream(file), hash);
  return hash.digest('base64');
}

/** Downloads `url` to `destination`, going on from what an earlier try left in `folder`. Throws with the part kept, or removed where it is of no use. */
export async function resumeDownload(fetch: Fetch, folder: string, url: string, destination: string, options: DownloadOptions & { sha512: string }, stallMs = STALL_MS): Promise<void> {
  const part = path.join(folder, `${createHash('sha256').update(options.sha512).digest('hex').slice(0, 24)}.part`);
  await mkdir(folder, { recursive: true });
  for (const name of await readdir(folder)) if (name !== path.basename(part)) await rm(path.join(folder, name), { force: true, recursive: true }); // another version's
  const had = await sizeOf(part);
  const abort = new AbortController();
  options.cancellationToken?.onCancel?.(() => abort.abort());
  let stall = setTimeout(() => {}, 0);
  const alive = () => { clearTimeout(stall); stall = setTimeout(() => abort.abort(Object.assign(new Error('the download stands still'), { code: 'ETIMEDOUT' })), stallMs); };
  alive();
  try {
    const response = await fetch(url, { headers: { ...options.headers, ...(had ? { Range: `bytes=${had}-` } : {}) }, signal: abort.signal, cache: 'no-store' });
    const range = /^bytes (\d+)-\d+\/(\d+)$/.exec(response.headers.get('content-range') ?? '');
    const fits = response.status === 206 ? Number(range?.[1]) === had : response.status !== 416 || Number(/^bytes \*\/(\d+)$/.exec(response.headers.get('content-range') ?? '')?.[1]) === had;
    if (!fits) {
      await rm(part, { force: true });
      throw Object.assign(new Error('the part does not fit the file'), { code: 'EPARTIAL' });
    }
    if (response.status !== 416) { // 416 with our own size: the part is the whole file already
      if (!response.ok || !response.body) throw Object.assign(new Error(`the server answered ${response.status}`), { code: `HTTP_${response.status}` });
      const from = response.status === 206 ? had : 0; // a server without Range sends the whole file
      const total = range ? Number(range[2]) : Number(response.headers.get('content-length') ?? 0);
      const started = Date.now();
      let transferred = from;
      const count = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          alive();
          transferred += chunk.length;
          options.onProgress?.({ total, delta: chunk.length, transferred, percent: total ? (transferred / total) * 100 : 0, bytesPerSecond: Math.round((transferred - from) / Math.max(0.001, (Date.now() - started) / 1000)) });
          done(null, chunk);
        },
      });
      await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream), count, createWriteStream(part, { flags: from ? 'a' : 'w' }), { signal: abort.signal });
    }
  } catch (error) {
    throw abort.signal.aborted && abort.signal.reason instanceof Error ? abort.signal.reason : error;
  } finally {
    clearTimeout(stall);
  }
  if (await sha512(part) !== options.sha512) {
    await rm(part, { force: true });
    throw Object.assign(new Error('the download does not match the release'), { code: 'ERR_CHECKSUM_MISMATCH' });
  }
  await rename(part, destination);
}

/** Gives a real electron-updater the resumable download, a way to end it and a folder of its own for the finished file. */
export function withResume<T extends ResumableUpdater>(updater: T, fetch: Fetch, Token: Cancellation): T {
  const download = updater.downloadUpdate.bind(updater);
  let token: InstanceType<Cancellation> | undefined;
  updater.downloadUpdate = () => download(token = new Token());
  updater.cancelDownload = () => token?.cancel();
  const whole = updater.httpExecutor.download.bind(updater.httpExecutor);
  const helperOf = updater.getOrCreateDownloadHelper.bind(updater);
  updater.getOrCreateDownloadHelper = async () => {
    const helper = await helperOf();
    if (!Object.hasOwn(helper, 'cacheDirForPendingUpdate')) Object.defineProperty(helper, 'cacheDirForPendingUpdate', { value: path.join(helper.cacheDir, FINISHED_DIR) });
    return helper;
  };
  updater.httpExecutor.download = async (url, destination, options) => {
    if (!options.sha512) return whole(url, destination, options);
    const { cacheDir } = await updater.getOrCreateDownloadHelper();
    await dropLeftover(path.join(cacheDir, 'pending'));
    await resumeDownload(fetch, path.join(cacheDir, PART_DIR), url.href, destination, { ...options, sha512: options.sha512 });
    return destination;
  };
  // If the feed took a version back, a click can still install it. Never touch one offered to this process.
  let offered = false;
  let checked = false;
  updater.on('update-available', () => { offered = true; });
  updater.on('update-not-available', () => {
    if (offered || checked) return;
    checked = true;
    void updater.getOrCreateDownloadHelper().then(({ cacheDir }) => dropDuplicate(cacheDir, () => offered)).catch(() => {});
  });
  return updater;
}

/** The Windows setup keeps installer.exe for the next download by blocks. Only drop the updater's second file if both
 * match the updater's record. Check at most once per start, and never empty the folder: other files there stay. */
async function dropDuplicate(cache: string, offered: () => boolean): Promise<void> {
  const ready = path.join(cache, FINISHED_DIR);
  const info = path.join(ready, 'update-info.json');
  const kept = path.join(cache, 'installer.exe');
  const root = await lstat(cache);
  if (!root.isDirectory()) return;
  const dir = await lstat(ready);
  if (!dir.isDirectory() || dir.dev !== root.dev) return;
  const record = await lstat(info);
  if (!record.isFile() || record.size > 4096 || Date.now() - record.mtimeMs <= LEFTOVER_MS) return;
  const data = JSON.parse(await readFile(info, 'utf8'));
  if (typeof data?.fileName !== 'string' || !/^autark-windows-(x64|arm64)\.exe$/.test(data.fileName) || typeof data.sha512 !== 'string') return;
  const file = path.join(ready, data.fileName);
  const a = await lstat(kept);
  const b = await lstat(file);
  if (!a.isFile() || !b.isFile() || !a.size || a.size !== b.size || offered()) return;
  if (await sha512(kept) !== data.sha512 || offered() || await sha512(file) !== data.sha512) return;
  const unchanged = async (target: string, before: typeof a): Promise<boolean> => {
    const current = await lstat(target);
    return before.dev === current.dev && before.ino === current.ino && before.ctimeMs === current.ctimeMs && before.size === current.size;
  };
  if (!await unchanged(ready, dir) || !await unchanged(info, record) || !await unchanged(kept, a) || !await unchanged(file, b) || offered()) return;
  await unlink(file);
  if (!await unchanged(info, record) || offered()) return;
  await unlink(info);
  if (!offered()) await rmdir(ready);
}

async function dropLeftover(folder: string, now = Date.now()): Promise<void> {
  const found = await stat(path.join(folder, 'update-info.json')).catch(() => undefined);
  if (found && now - found.mtimeMs > LEFTOVER_MS) await rm(folder, { recursive: true, force: true }).catch(() => {});
}
