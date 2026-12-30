// FileStore: content-addressed blobs at <blobs>/ab/cd/<sha256> plus metadata rows in `files`.
// Owns: hashing, atomic blob writes (temp + rename, mode 0600), mime detection, image size,
// lazy text extraction (text files, PDFs, Office documents – office.ts) cached in files.text_preview; MM6: removing one file
// (blob, files row, media row and its search entry) when asked – never while the same bytes
// are being stored, and a put of those bytes waits for a running removal – plus the blob
// clean-up of this store (files/cleanup.ts: queue, batch, start-up reconcile). putOutput marks a tool's answer only when
// new (files/tool-outputs.ts; how it goes again: output-retirement.ts); a put or putPath of the same bytes makes it a file
// somebody keeps. A read of a file whose row came from another of the person's PCs fetches its bytes first (deps.missing:
// devices/sync/blobs.ts needBlob, compose/services.ts);
// B-080: so does local(id), the path for readers that open the blob themselves (media.view, listening, export).
// Never: decides on its own that a file may go (the clean-up asks files/references.ts, the
// person confirms media.delete), trusts file names for binary types, or parses a PDF before
// someone asks for its text.

import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Clock, FileStore, Logger } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { FileRef } from '../../shared/model/system.ts';
import { readStored } from '../../shared/voice/heard.ts';
import { MediaRepo } from '../media/repo.ts';
import { FileRepo, isSound } from '../store/files.ts';
import { ROOT_SETTINGS } from '../root/layout.ts';
import type { Timers } from '../../shared/flow/timers.ts';
import { BlobCleanup, graceFromEnv, type Reclaimer } from './cleanup.ts';
import { detectMime, imageSize, isTextMime } from './mime.ts';
import { blobParts } from '../../shared/files/serving.ts';
import { extractPdfText, PDF_LIMITS, type PdfTextExtractor } from './pdf.ts';
import { OFFICE_LIMITS } from './office-package.ts';
import { officeKind, officeText } from './office.ts';
import { OutputRetirement, type OutputRemoval } from './output-retirement.ts';
import { checkRoom, diskFull, noRoom, type FreeBytes } from './room.ts';
import { isOutput, keepForGood, keepSharedOutput, markOutput } from './tool-outputs.ts';

export interface FileStoreDeps {
  db: Db;
  blobs: string; // Paths.blobs
  clock: Clock;
  log: Logger;
  pdfText?: PdfTextExtractor; // injectable for tests
  maxPutBytes?: number; // in-memory put() limit, default 100 MiB
  free?: FreeBytes; // the disk's free bytes, putPath()'s only limit (tests inject it)
  /** MM6 clean-up: files younger than this stay (default 60 s; tests shorten it). */
  graceMs?: number;
  /** MM6 clean-up: the retry timer (tests inject fakes). */
  timers?: Timers;
  /** <data>/settings.json – a setting naming a file keeps it (default: beside the blobs folder, <data>/blobs). */
  settingsFile?: string;
  /** A file whose row is here but whose bytes are not (they live on another of the person's PCs): fetches them, true when they are here now. */
  missing?: (id: string) => Promise<boolean>;
}

const SHA256 = /^[a-f0-9]{64}$/;
/** The in-memory put() limit (also what a download into the store may hold: apps/result-files.ts). */
export const MAX_PUT_BYTES = 100 * 1024 * 1024;
const TEXT_CACHE_CHARS = 100_000;
const TEXT_READ_BYTES = 512 * 1024;
const SNIFF_BYTES = 64 * 1024;
const STORED_KEEP = 2000; // remembered "stored at" entries before old ones are dropped

function cleanFileName(name: string): string {
  const base = path.basename(String(name || 'file')).replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_').trim();
  return (base || 'file').slice(0, 200);
}

export class Blobs implements FileStore, Reclaimer {
  /** The blob clean-up of this store (MM6). */
  readonly cleanup: BlobCleanup;
  private readonly deps: FileStoreDeps;
  private readonly repo: FileRepo;
  private readonly inflight = new Map<string, Promise<string>>();
  private readonly writing = new Map<string, number>(); // id → puts storing these bytes right now
  private readonly removing = new Map<string, Promise<void>>(); // id → running removal
  private readonly stored = new Map<string, number>(); // id → last put/putPath in this process
  private readonly outputs: OutputRetirement; // how a tool's answer goes
  private readonly loans = new Map<string, { users: number; fresh: Promise<boolean> }>(); // id → borrow() of these bytes now; fresh: they were not here before

  constructor(deps: FileStoreDeps) {
    this.deps = deps;
    this.repo = new FileRepo(deps.db);
    this.outputs = new OutputRetirement({
      db: deps.db, clock: deps.clock, log: deps.log, repo: this.repo, blobs: deps.blobs, path: (id) => this.path(id),
      writing: (id) => this.writing.has(id), removing: (id) => this.removing.has(id),
    });
    this.outputs.recover();
    this.cleanup = new BlobCleanup({
      db: deps.db, clock: deps.clock, log: deps.log, tempDir: path.join(deps.blobs, 'tmp'),
      graceMs: deps.graceMs ?? graceFromEnv(), timers: deps.timers, settingsFile: deps.settingsFile ?? path.join(path.dirname(deps.blobs), ROOT_SETTINGS),
      remove: (id) => this.remove(id), storedAt: (id) => this.stored.get(id),
    });
  }

  path(id: string): string {
    if (!SHA256.test(id)) throw new WorkforceError('bad_request', 'Invalid file id.');
    return path.join(this.deps.blobs, ...blobParts(id));
  }

  /** B-080: the path of a stored file's bytes, fetched through `missing` first when they are not here (a failed fetch leaves the read to fail). */
  async local(id: string): Promise<string> {
    const file = this.path(id);
    if (this.deps.missing && !(await exists(file))) await this.deps.missing(id).catch(() => false);
    return file;
  }

  get(id: string): FileRef | undefined {
    return SHA256.test(id) ? this.repo.get(id) : undefined;
  }

  put(data: Uint8Array, name: string, mime?: string): Promise<FileRef> {
    return this.putBytes(data, name, mime);
  }

  /** The full text of a tool's answer: no media row, no card on other devices, and it goes when nothing needs it any more. */
  putOutput(data: Uint8Array, name: string, itemId = ''): Promise<FileRef> {
    return this.putBytes(data, name, 'text/plain', undefined, itemId);
  }

  shareOutput(id: string): void {
    keepSharedOutput(this.deps.db, id, this.deps.clock.now());
  }

  async putTemporary(source: Uint8Array | string, name: string, mime: string, holdMs: number) {
    const ref = typeof source === 'string' ? await this.putFile(source, name, mime, false, { holdMs }) : await this.putBytes(source, name, mime, { holdMs });
    // The normal removal guard also protects overlapping users of the same bytes.
    this.hold(ref.id);
    let held = true;
    const release = (restart = true) => {
      if (!held) return;
      held = false;
      this.release(ref.id);
      if (!restart) return;
      try { this.cleanup.finishTemporary(ref.id, this.deps.clock.now() + holdMs); }
      catch (error) { this.deps.log.warn('temporary file hold not extended', { id: ref.id, error: String(error) }); }
    };
    return { ref, release };
  }

  /**
   * Bytes another PC sent for one use (voice/linked-hearing.ts): release() takes them away again, unless they were here
   * before, were stored to stay meanwhile, or someone still uses them. Their row stays: a message of that PC may name it, and
   * its removal here would travel there (devices/sync). Who needs the bytes later fetches them (deps.missing).
   */
  async borrow(data: Uint8Array, name: string, mime: string) {
    const id = createHash('sha256').update(data).digest('hex');
    this.hold(id);
    // Counted in the same step as held: a release() running now sees this user, or has begun to take the bytes away.
    // A disk that gives no answer is no proof that nothing was here: then the bytes stay when the loan ends.
    const loan = this.loans.get(id) ?? { users: 0, fresh: Promise.resolve(this.removing.get(id)).then(() => exists(this.path(id), true).catch(() => true)).then((here) => !here) };
    this.loans.set(id, loan);
    loan.users++;
    let held = true;
    const release = async (): Promise<void> => {
      if (!held) return;
      held = false;
      const fresh = await loan.fresh;
      this.release(id);
      if (--loan.users > 0 || this.loans.get(id) !== loan) return;
      this.loans.delete(id);
      if (fresh) await this.dropBytes(id);
    };
    try {
      await loan.fresh; // looked at before these bytes are written
      return { ref: await this.putBytes(data, name, mime, {}), release };
    } catch (error) {
      await release();
      throw error;
    }
  }

  /** `temporary`: a stored row stays untouched; with `holdMs` a new file is queued for the clean-up. `output`: the journal row of a tool's answer. */
  private async putBytes(data: Uint8Array, name: string, mime?: string, temporary?: { holdMs?: number }, output?: string): Promise<FileRef> {
    const limit = this.deps.maxPutBytes ?? MAX_PUT_BYTES;
    if (!(data instanceof Uint8Array) || data.byteLength === 0) throw new WorkforceError('bad_request', 'The file is empty.');
    if (data.byteLength > limit) throw new WorkforceError('bad_request', `Choose a file smaller than ${Math.floor(limit / 1024 / 1024)} MB.`);
    const id = createHash('sha256').update(data).digest('hex');
    const target = this.path(id);
    this.hold(id);
    try {
      await this.removing.get(id); // the same bytes are being removed: store them again afterwards
      const fresh = !(await exists(target, output !== undefined));
      if (fresh) {
        const temp = await this.tempPath();
        try {
          const handle = await open(temp, 'wx', 0o600);
          try { await handle.writeFile(data); } finally { await handle.close(); }
          await this.commit(temp, target);
        } finally {
          await rm(temp, { force: true });
        }
      }
      // Whose file it is, its card and its place in the clean-up are written in one transaction.
      return this.deps.db.tx(() => this.register(id, cleanFileName(name), data.byteLength, data.subarray(0, SNIFF_BYTES), mime, temporary, output, fresh));
    } finally {
      this.release(id);
    }
  }

  /**
   * `take`: the source is the caller's own temp file and becomes the blob itself (renamed), so some GB need no second room on
   * the disk; what is left of it the caller removes. Without it the source stays as it is and is copied.
   */
  putPath(source: string, mime?: string, _conversationId?: string, options: { take?: boolean } = {}): Promise<FileRef> {
    return this.putFile(source, path.basename(source), mime, options.take === true);
  }

  private async putFile(source: string, name: string, mime: string | undefined, take: boolean, temporary?: { holdMs: number }): Promise<FileRef> {
    let info;
    try { info = await stat(source); } catch { throw new WorkforceError('not_found', 'The file could not be found.'); }
    if (!info.isFile()) throw new WorkforceError('bad_request', 'Choose a file, not a folder.');
    if (info.size === 0) throw new WorkforceError('bad_request', 'The file is empty.');
    const coming = { name, size: info.size };
    if (!take) await checkRoom(this.deps.blobs, coming, info.size, this.deps.free);

    // Stream: hash and copy in one pass, never holding the whole file in memory.
    const temp = await this.tempPath();
    const hash = createHash('sha256');
    const head: Buffer[] = [];
    let headBytes = 0;
    let size = 0;
    try {
      const handle = take ? undefined : await open(temp, 'wx', 0o600);
      try {
        for await (const chunk of createReadStream(source, { highWaterMark: 1024 * 1024 }) as AsyncIterable<Buffer>) {
          hash.update(chunk);
          size += chunk.length;
          if (headBytes < SNIFF_BYTES) { head.push(chunk.subarray(0, SNIFF_BYTES - headBytes)); headBytes += Math.min(chunk.length, SNIFF_BYTES - headBytes); }
          await handle?.writeFile(chunk); // a single write may have written only part of the buffer
        }
      } finally { await handle?.close(); }
      const id = hash.digest('hex');
      const target = this.path(id);
      this.hold(id);
      try {
        await this.removing.get(id);
        if (!(await exists(target))) await (take ? this.moveIn(source, temp, target, size) : this.commit(temp, target));
        return this.deps.db.tx(() => this.register(id, cleanFileName(name), size, Buffer.concat(head), mime, temporary));
      } finally {
        this.release(id);
      }
    } catch (error) {
      throw diskFull(error) ? noRoom(coming) : error;
    } finally {
      await rm(temp, { force: true });
    }
  }

  async read(id: string): Promise<Uint8Array> {
    if (!this.get(id)) throw new WorkforceError('not_found', 'This file does not exist.');
    const file = await this.local(id);
    try { return new Uint8Array(await readFile(file)); } catch { throw new WorkforceError('not_found', 'The stored file is missing.'); }
  }

  async text(id: string, maxChars = TEXT_CACHE_CHARS): Promise<string | undefined> {
    const file = this.get(id);
    if (!file) return undefined;
    const cached = this.repo.cachedText(id);
    if (cached !== undefined) return (isSound(file.mime) ? readStored(cached).text : cached).slice(0, maxChars) || undefined;
    if (!isTextMime(file.mime) && file.mime !== 'application/pdf' && !officeKind(file.mime)) return undefined;

    // One extraction per file at a time, however many callers ask concurrently.
    let pending = this.inflight.get(id);
    if (!pending) {
      pending = this.extract(file).finally(() => this.inflight.delete(id));
      this.inflight.set(id, pending);
    }
    const text = await pending;
    return text ? text.slice(0, maxChars) : undefined;
  }

  // ------------------------------------------------------------------ MM6: removal and clean-up

  /**
   * Removes one file now: the blob, then (in one transaction) its media row with the search
   * entry and the files row – the cached text (e.g. a transcript) goes with it. False while
   * the same bytes are being stored or removed, or when the blob cannot be deleted (rows stay).
   * Callers check the uses first (files/references.ts). Automatic outputs also check again at commit.
   */
  async remove(id: string, output?: OutputRemoval): Promise<boolean> {
    if (!SHA256.test(id) || this.writing.has(id) || this.removing.has(id)) return false;
    if (output) this.outputs.recover();
    let finish: () => void = () => undefined;
    this.removing.set(id, new Promise<void>((resolve) => { finish = resolve; }));
    try {
      if (output) {
        const gone = await this.outputs.remove(id, output);
        if (gone) this.stored.delete(id);
        return gone;
      }
      const preview = new MediaRepo(this.deps.db).previewOf(id); // 17.11.2026: a video's light copy has no row of its own and goes with it
      await rm(this.path(id), { force: true });
      if (this.writing.has(id)) return false; // a put of these bytes waits for us and writes the blob again; its row stays
      this.deps.db.tx(() => {
        new MediaRepo(this.deps.db).remove(id);
        this.repo.remove(id);
      });
      this.stored.delete(id);
      if (preview && preview !== id) await this.remove(preview); // the copy is a removal of its own: it has no row but its file's, and no other use
      return true;
    } catch (error) {
      this.deps.log.warn('file not removed', { id, error: String(error) });
      return false;
    } finally {
      this.removing.delete(id);
      finish();
    }
  }

  /** Queues files a deletion or a transcribed dictation take may have freed, due now or at `notBefore` (files/cleanup.ts decides). */
  reclaim(fileIds: Iterable<string>, options: { notBefore?: number } = {}): void {
    try { this.cleanup.enqueue(fileIds, options.notBefore); } catch (error) { this.deps.log.warn('file clean-up not queued', { error: String(error) }); }
  }

  /** Start-up: the bounded orphan reconcile of the clean-up. */
  reconcileOrphans(): void {
    this.cleanup.reconcile();
  }

  // ------------------------------------------------------------------ internals

  private async extract(file: FileRef): Promise<string> {
    let text: string;
    if (file.mime === 'application/pdf') {
      const started = this.deps.clock.now();
      text = file.size > PDF_LIMITS.bytes ? '' : (await (this.deps.pdfText ?? extractPdfText)(await this.read(file.id))).slice(0, PDF_LIMITS.chars);
      this.deps.log.debug('pdf text extracted', { id: file.id, chars: text.length, ms: this.deps.clock.now() - started });
    } else if (officeKind(file.mime)) {
      text = file.size > OFFICE_LIMITS.bytes ? '' : await officeText(await this.read(file.id), officeKind(file.mime)!);
    } else {
      const handle = await open(await this.local(file.id), 'r');
      try {
        const buffer = Buffer.alloc(Math.min(file.size, TEXT_READ_BYTES));
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
        text = new TextDecoder('utf-8').decode(buffer.subarray(0, bytesRead)).replace(/�+$/u, '');
      } finally { await handle.close(); }
    }
    text = text.slice(0, TEXT_CACHE_CHARS);
    this.repo.setText(file.id, text.trim() ? text : '');
    return text.trim() ? text : '';
  }

  private register(id: string, name: string, size: number, head: Uint8Array, hint?: string, temporary?: { holdMs?: number }, output?: string, fresh = false): FileRef {
    const mime = detectMime(head, name, hint);
    const dims = mime.startsWith('image/') ? imageSize(head, mime) : undefined;
    const existing = this.repo.get(id);
    if (temporary && existing) return existing;
    if (!temporary) this.loans.delete(id); // stored to stay: no borrow() takes these bytes away
    // insert keeps a stored row (a later Office name still refines a .zip's type); only a temporary put leaves it untouched.
    let ref = this.repo.insert({ id, name, mime, size, createdAt: this.deps.clock.now(), ...(dims ?? {}) });
    if (output !== undefined) {
      // With either bytes or card here already, only an unbroken mark says they are a tool's alone.
      if ((fresh && !existing) || isOutput(this.deps.db, id)) markOutput(this.deps.db, id, output, this.deps.clock.now());
    } else if (!temporary && isOutput(this.deps.db, id)) {
      keepForGood(this.deps.db, id);
      // The card says from now on what it is: under its new name and time, which also sends it to the other devices.
      if (existing) ref = this.repo.takeOver(id, SHA256.test(name) ? existing.name : name, mime, this.deps.clock.now());
    }
    if (temporary?.holdMs !== undefined) this.cleanup.trackTemporary(id, ref.createdAt + temporary.holdMs);
    else if (existing) this.cleanup.finishTemporary(id);
    this.noteStored(id);
    return ref;
  }

  /** Same bytes stored again count as young for the clean-up (the files row keeps its first time). */
  private noteStored(id: string): void {
    this.stored.delete(id);
    this.stored.set(id, this.deps.clock.now());
    if (this.stored.size > STORED_KEEP) {
      for (const key of this.stored.keys()) { this.stored.delete(key); if (this.stored.size <= STORED_KEEP / 2) break; }
    }
  }

  private hold(id: string): void {
    this.writing.set(id, (this.writing.get(id) ?? 0) + 1);
  }

  private release(id: string): void {
    const left = (this.writing.get(id) ?? 1) - 1;
    if (left > 0) this.writing.set(id, left); else this.writing.delete(id);
  }

  /** The bytes alone, under the guards of remove(). */
  private async dropBytes(id: string): Promise<void> {
    if (this.writing.has(id) || this.removing.has(id)) return;
    let finish: () => void = () => undefined;
    this.removing.set(id, new Promise<void>((resolve) => { finish = resolve; }));
    try {
      await rm(this.path(id), { force: true });
      this.stored.delete(id);
    } catch (error) {
      this.deps.log.warn('borrowed file not removed', { id, error: String(error) });
    } finally {
      this.removing.delete(id);
      finish();
    }
  }

  private async tempPath(): Promise<string> {
    const dir = path.join(this.deps.blobs, 'tmp');
    await mkdir(dir, { recursive: true });
    return path.join(dir, `${randomUUID()}.part`);
  }

  /** The caller's own file becomes the blob; where it cannot be renamed (another disk, a virus scanner holds it) it is copied. */
  private async moveIn(source: string, temp: string, target: string, size: number): Promise<void> {
    try { await this.commit(source, target); return; } catch (error) { this.deps.log.debug('file copied into the store, not renamed', { error: String(error) }); }
    await checkRoom(this.deps.blobs, { name: path.basename(source), size }, size, this.deps.free);
    await copyFile(source, temp);
    await this.commit(temp, target);
  }

  private async commit(temp: string, target: string): Promise<void> {
    await mkdir(path.dirname(target), { recursive: true });
    try {
      await rename(temp, target);
    } catch (error) {
      // A concurrent writer may have stored the same content first – identical bytes, fine.
      if (!(await exists(target))) throw error;
    }
  }
}

async function exists(file: string, mustKnow = false): Promise<boolean> {
  try { await stat(file); return true; } catch (error) {
    if (mustKnow && (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return false;
  }
}
