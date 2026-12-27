// B-047 D14: download the catalog's pinned files over HTTPS. Resume each with Range, hashing the
// bytes already on disk first. A 200 instead of 206 starts that file over; a bad checksum or
// oversized response discards only that file. A stalled transfer times out after IDLE_MS.
// One writer per model. The checked set becomes visible together, with its manifest, by rename.
// Owns: transfer, verification and install order. Never: accepts file names from the network.

import { createHash, type Hash } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { LocalSpeechModel, SpeechFile } from '../../../shared/model/local-speech-models.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { isInstalled, MANIFEST, modelDir, modelHash, partFile, pendingDir, speechRoot, unpackDir } from './store.ts';

export const IDLE_MS = 60_000;
export const PROGRESS_MS = 500;
const DISK_MARGIN = 50_000_000;

export type DownloadFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface InstallDeps {
  dataDir: string;
  fetch?: DownloadFetch;
  /** Bytes so far / in all while it downloads; 'unpacking' while installing the verified set. */
  progress?: (state: 'downloading' | 'unpacking', done: number, total: number) => void;
  /** Free bytes on the disk of `dir` (default: statfs; undefined = unknown, not checked). */
  freeDisk?: (dir: string) => Promise<number | undefined>;
  /** Disk space that must stay free after this install, besides the model's own files (default none). */
  keepFree?: number;
  /** Ends the download (the .part file stays for a later try); the install then rejects with code 'cancelled'. */
  signal?: AbortSignal;
  idleMs?: number;
  now?: () => number;
}

const fail = (message: string) => new WorkforceError('unavailable', message);
const stopped = (model: LocalSpeechModel) => new WorkforceError('cancelled', `The download of ${model.label} was stopped.`);

/** Free bytes on the disk of `dir` (statfs), undefined when unknown. */
export async function diskFree(dir: string): Promise<number | undefined> {
  try { const info = await statfs(dir); return Number(info.bavail) * Number(info.bsize); } catch { return undefined; }
}

async function sizeOf(file: string): Promise<number> {
  try { return (await stat(file)).size; } catch { return 0; }
}

async function hashInto(file: string, hash: Hash): Promise<void> {
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
}

const running = new Map<string, Promise<void>>(); // part file → its install (any caller: voice pulls, the sound model, the auto download)

export function installing(dataDir: string, model: LocalSpeechModel): boolean {
  return running.has(partFile(dataDir, model));
}

/**
 * Downloads, verifies and installs `model` (nothing when it is installed already) – any catalog entry with a
 * download: speech to text, a voice, the VAD or (B-058) the audio tagger. A second call for the same model
 * and data folder joins the running one (two writers of one .part file break each other's checksum); only
 * the first caller gets progress.
 */
export function installModel(model: LocalSpeechModel, deps: InstallDeps): Promise<void> {
  const key = partFile(deps.dataDir, model);
  const known = running.get(key);
  if (known) return known;
  const job = installNow(model, deps).finally(() => running.delete(key));
  running.set(key, job);
  return job;
}

async function installNow(model: LocalSpeechModel, deps: InstallDeps): Promise<void> {
  const root = speechRoot(deps.dataDir);
  await mkdir(root, { recursive: true });
  if (isInstalled(deps.dataDir, model)) return;
  if (deps.signal?.aborted) throw stopped(model);
  const pending = partFile(deps.dataDir, model);
  const stage = pendingDir(deps.dataDir, model);
  // Never send a Range request based on an old archive or a different revision.
  if (!(await stat(stage).catch(() => undefined))?.isDirectory()) {
    await rm(pending, { force: true, recursive: true });
    await mkdir(stage, { recursive: true });
  }
  await rm(unpackDir(deps.dataDir, model), { force: true, recursive: true });
  const { parts, bytes: total } = model.download;
  let remaining = total;
  for (const file of parts) {
    const part = path.join(stage, file.file);
    const size = await sizeOf(part);
    if (size > file.bytes) await rm(part, { force: true });
    else remaining -= size;
  }
  const free = await (deps.freeDisk ?? diskFree)(root);
  const needed = remaining + DISK_MARGIN + (deps.keepFree ?? 0);
  if (free !== undefined && free < needed) throw new WorkforceError('unavailable', `Not enough disk space for ${model.label}: it needs about ${Math.ceil(needed / 1_000_000)} MB, ${Math.floor(free / 1_000_000)} MB are free.`, { details: { disk: true } });

  let verified = 0;
  for (const file of parts) {
    if (deps.signal?.aborted) throw stopped(model);
    const part = path.join(stage, file.file);
    const have = await sizeOf(part);
    let hash = createHash('sha256');
    if (have > 0) await hashInto(part, hash);
    if (deps.signal?.aborted) throw stopped(model);
    if (have < file.bytes) hash = await fetchInto(model, file, part, have, hash, deps, verified);
    if (hash.digest('hex') !== file.sha256) {
      await rm(part, { force: true });
      throw fail(`The download of ${model.label} was damaged (its checksum does not match). Try again.`);
    }
    verified += file.bytes;
  }
  if (deps.signal?.aborted) throw stopped(model);
  deps.progress?.('unpacking', total, total);
  const dir = modelDir(deps.dataDir, model);
  await writeFile(path.join(stage, MANIFEST), JSON.stringify({ id: model.id, sha256: modelHash(model), installedAt: (deps.now ?? Date.now)() }));
  await rm(dir, { recursive: true, force: true });
  await rename(stage, dir);
  await rm(pending, { recursive: true, force: true });
}

/** Range and checksum are per file; progress covers the whole set. */
async function fetchInto(model: LocalSpeechModel, file: SpeechFile, part: string, have: number, hash: Hash, deps: InstallDeps, verified: number): Promise<Hash> {
  const total = file.bytes;
  const report = (done: number) => deps.progress?.('downloading', verified + done, model.download.bytes);
  const controller = new AbortController();
  const idleMs = deps.idleMs ?? IDLE_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const alive = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), idleMs);
    (timer as { unref?: () => void }).unref?.();
  };
  const now = deps.now ?? Date.now;
  const onStop = () => controller.abort();
  if (deps.signal?.aborted) controller.abort(); else deps.signal?.addEventListener('abort', onStop, { once: true });
  alive();
  let output: ReturnType<typeof createWriteStream> | undefined;
  let oversize = false; // the server's file is not the catalog's: the part goes, the next try starts clean
  try {
    const headers: Record<string, string> = { Accept: 'application/octet-stream' };
    if (have > 0) headers.Range = `bytes=${have}-`;
    let response = await (deps.fetch ?? fetch)(file.url, { headers, redirect: 'follow', signal: controller.signal });
    if (response.status === 416 && have > 0) { // the part is not what the server has: start over
      await response.body?.cancel().catch(() => undefined);
      response = await (deps.fetch ?? fetch)(file.url, { headers: { Accept: 'application/octet-stream' }, redirect: 'follow', signal: controller.signal });
      have = 0;
    }
    if (response.url && !response.url.startsWith('https://')) { await response.body?.cancel().catch(() => undefined); throw fail(`The download of ${model.label} was redirected away from HTTPS.`); }
    const resumed = have > 0 && response.status === 206;
    if (!response.ok || !response.body || (response.status !== 200 && !resumed)) {
      await response.body?.cancel().catch(() => undefined);
      throw fail(`The download server answered ${response.status} for ${model.label}. Try again later.`);
    }
    if (!resumed) { have = 0; hash = createHash('sha256'); }
    output = createWriteStream(part, { flags: resumed ? 'a' : 'w' });
    const sink = output;
    const opened = new Promise<void>((resolve, reject) => { sink.once('error', reject); sink.once('open', () => resolve()); });
    await opened;
    let done = have;
    let shown = 0;
    report(done);
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      alive();
      done += chunk.byteLength;
      if (done > total) { oversize = true; throw fail(`The download of ${model.label} is larger than expected.`); }
      hash.update(chunk);
      if (sink.errored) throw sink.errored; // review fix: a failed write (disk full, locked file) never drains – waiting for it hung the pull for good
      if (!sink.write(chunk)) await once(sink, 'drain'); // rejects on the stream's 'error'
      if (now() - shown >= PROGRESS_MS) { shown = now(); report(done); }
    }
    await new Promise<void>((resolve, reject) => sink.end((error?: Error | null) => (error ? reject(error) : resolve())));
    output = undefined;
    if (done !== total) throw fail(`The download of ${model.label} stopped before it finished. Try again – it continues where it stopped.`);
    report(done);
    return hash;
  } catch (error) {
    if (deps.signal?.aborted) throw stopped(model);
    if (error instanceof WorkforceError) throw error;
    throw fail(controller.signal.aborted
      ? `The download of ${model.label} stalled. Try again – it continues where it stopped.`
      : `Could not download ${model.label}. Check the connection and try again – it continues where it stopped.`);
  } finally {
    if (timer) clearTimeout(timer);
    deps.signal?.removeEventListener('abort', onStop);
    if (output) await new Promise<void>((resolve) => output!.end(() => resolve()));
    if (oversize) await rm(part, { force: true });
  }
}
