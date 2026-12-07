// Owns: resumable phone file copies, local staging and end-to-end SHA-256 verification. Never replaces a destination.
import { createHash, randomBytes } from 'node:crypto';
import { link, lstat, mkdir, open, rm, rmdir, type FileHandle } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { hostname } from 'node:os';
import { WorkforceError } from '../../shared/errors.ts';

export const PHONE_FILE_CHUNK = 384 * 1024;
const MAX_SIZE = 8 * 1024 ** 3;
const activeLocal = new Set<string>();
export type PhoneFileRequest = (args: Record<string, unknown>, cleanup?: boolean) => Promise<unknown>;
export type PhoneFileArgs = { action: 'list' | 'pull' | 'push'; path: string; local?: string; after?: string; serial?: string };
export type PhoneFileStep = (serial: string | undefined, args: Record<string, unknown>, options?: import('./driver.ts').PhoneStepOptions) => Promise<unknown>;

function payload(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
  return value as Record<string, unknown>;
}
const invalid = () => new WorkforceError('conflict', 'Unexpected file response. Update Autark on both devices.');
function sizeOf(size: unknown): number {
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0 || size > MAX_SIZE)
    throw new WorkforceError('bad_request', 'File must be no larger than 8 GiB.');
  return size;
}

async function info(path: string) {
  try { return await lstat(path); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
}

async function hashPrefix(file: FileHandle, limit: number, hash: ReturnType<typeof createHash>, signal: AbortSignal) {
  const block = Buffer.alloc(PHONE_FILE_CHUNK);
  for (let at = 0; at < limit;) {
    signal.throwIfAborted();
    const { bytesRead } = await file.read(block, 0, Math.min(block.length, limit - at), at);
    if (!bytesRead) throw new WorkforceError('conflict', 'The partial file changed. Restart the copy.');
    hash.update(block.subarray(0, bytesRead));
    at += bytesRead;
  }
}

export async function phoneFileCopy(
  request: PhoneFileRequest, args: PhoneFileArgs, signal: AbortSignal,
  progress: (bytes: number, size: number) => void = () => {},
): Promise<unknown> {
  const { action, path, local } = args;
  signal.throwIfAborted();
  if (action === 'list') {
    const page = payload(await request({ action, path, ...(args.after ? { after: args.after } : {}) }));
    if (!Array.isArray(page.entries) || page.entries.length > 100 ||
        !(page.next === null || (typeof page.next === 'string' && page.next.length <= 1024)) ||
        !page.entries.every((e) => e && typeof e.name === 'string' && e.name.length <= 1024 &&
          typeof e.isDir === 'boolean' && Number.isSafeInteger(e.size) && Number.isFinite(e.modified))) throw invalid();
    return { entries: page.entries.map(({ name, size, modified, isDir }) => ({ name, size, modified, isDir })), next: page.next };
  }
  if (!local) throw new WorkforceError('bad_request', 'Set local to the source (push) or destination (pull) file on this PC.');
  const id = randomBytes(16).toString('hex');
  const pushing = action === 'push';
  const copyKey = createHash('sha256').update(JSON.stringify([hostname(), args.serial, local, path])).digest('hex');
  const stage = pushing ? undefined : join(dirname(local), '.autark-copy-' + copyKey.slice(0, 24));
  const temp = stage && join(stage, basename(local) + '.part');
  const lock = process.platform === 'win32' ? local.toLowerCase() : local;
  if (activeLocal.has(lock)) throw new WorkforceError('conflict', 'A copy already uses this local filename.');
  activeLocal.add(lock);
  let file: FileHandle | undefined;
  let completed = false, begun = false, keep = false, owned = false, opened = false, offset = 0, size = 0;
  try {
    if (temp && stage) {
      if (await info(local)) throw new WorkforceError('conflict', 'The PC destination already exists. Choose a new name.');
      await mkdir(stage, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
      if (!(await info(stage))?.isDirectory()) throw new WorkforceError('forbidden', 'The copy folder is not a real directory.');
      const part = await info(temp);
      if (part && !part.isFile()) throw new WorkforceError('forbidden', 'The partial file is not a regular file.');
      file = await open(temp, part ? 'r+' : 'wx+', 0o600);
      owned = true;
      // A hard stop could leave a partial chunk. Re-read the final short chunk if necessary.
      offset = Math.floor(sizeOf((await file.stat()).size) / PHONE_FILE_CHUNK) * PHONE_FILE_CHUNK;
      await file.truncate(offset);
    } else file = await open(local, 'r');
    const source = pushing ? await file.stat() : undefined;
    if (source && !source.isFile()) throw new WorkforceError('bad_request', 'The PC source must be a regular file.');
    const length = source ? sizeOf(source.size) : undefined;
    begun = true;
    const init = payload(await request({ action, path, id, ...(length === undefined ? { offset } : { size: length, resume: copyKey }) }));
    size = sizeOf(init.size);
    if (length !== undefined && length !== size) throw invalid();
    const from = sizeOf(init.offset);
    if (from > size || (from !== size && from % PHONE_FILE_CHUNK !== 0) || (!pushing && from !== offset)) throw invalid();
    offset = from;
    opened = true;
    const hash = createHash('sha256');
    await hashPrefix(file, offset, hash, signal);
    while (offset < size) {
      signal.throwIfAborted();
      const count = Math.min(PHONE_FILE_CHUNK, size - offset);
      if (pushing) {
        const bytes = Buffer.allocUnsafe(count);
        for (let at = 0; at < count;) {
          const { bytesRead } = await file.read(bytes, at, count - at, offset + at);
          if (!bytesRead) throw new WorkforceError('conflict', 'The PC source file changed during the copy.');
          at += bytesRead;
        }
        const ack = payload(await request({ action: 'chunk', id, offset, data: bytes.toString('base64') }));
        if (ack.offset !== offset + count) throw invalid();
        hash.update(bytes);
      } else {
        const reply = payload(await request({ action: 'chunk', id, offset }));
        if (reply.offset !== offset + count || typeof reply.data !== 'string' || reply.data.length !== Math.ceil(count / 3) * 4) throw invalid();
        const bytes = Buffer.from(reply.data, 'base64');
        if (bytes.length !== count) throw invalid();
        for (let at = 0; at < count;) {
          const { bytesWritten } = await file.write(bytes, at, count - at, offset + at);
          if (!bytesWritten) throw new WorkforceError('conflict', 'Could not write the partial file.');
          at += bytesWritten;
        }
        hash.update(bytes);
      }
      offset += count;
      progress(offset, size);
    }
    const sha256 = hash.digest('hex');
    if (source) {
      const current = await file.stat();
      if (source.size !== current.size || source.mtimeMs !== current.mtimeMs)
        throw new WorkforceError('conflict', 'The PC source file changed during the copy.');
    }
    signal.throwIfAborted();
    const end = payload(await request({ action: 'finish', path, id, offset, ...(pushing ? { sha256 } : {}) }));
    if (end.bytes !== size || end.sha256 !== sha256) throw new WorkforceError('conflict', 'SHA-256 did not match; the copy was not verified.');
    if (temp) {
      signal.throwIfAborted();
      await file.sync();
      await file.close();
      signal.throwIfAborted();
      // Same-directory hard link publishes a fully written file, atomically refusing an existing destination.
      await link(temp, local);
    }
    completed = true;
    return { path, local, bytes: size, sha256 };
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'EEXIST') throw new WorkforceError('conflict', 'The PC destination already exists. Choose a new name.');
    if (error instanceof WorkforceError && error.details?.filesOff !== true &&
        (error.code === 'unavailable' || error.code === 'timeout' || error.code === 'rate_limited' || (opened && error.code === 'not_found'))) {
      keep = (opened || offset > 0) && !signal.aborted;
      if (keep) {
        const mb = (n: number) => (n / 1024 ** 2).toFixed(1);
        const position = opened ? mb(offset) + ' of ' + mb(size) + ' MiB' : mb(offset) + ' MiB already saved';
        throw new WorkforceError(error.code, 'Copy stopped at ' + position + '. ' + error.message +
          ' Run the same copy again after reconnecting, on the same network or after the relay limit resets.');
      }
    }
    throw error;
  } finally {
    if (keep && owned) await file?.sync().catch(() => undefined);
    await file?.close().catch(() => undefined);
    if (temp && stage && owned && !keep) {
      await rm(temp, { force: true }).catch(() => undefined);
      await rmdir(stage).catch(() => undefined);
    }
    activeLocal.delete(lock);
    if (begun && !completed) void request({ action: keep ? 'pause' : 'abort', path, id }, true).catch(() => undefined);
  }
}
