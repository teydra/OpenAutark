// A private, streaming ZIP of a stopped company's local data. No traversal of links or junctions.
// Owns: The per-company archive and its transient-file exclusions.
import { companyOwnership } from '../../host/company-ownership.ts';
import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { lstat, mkdir, readdir, realpath, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import type { PassThrough } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ZipFile } from 'yazl';
import { WorkforceError } from '../../shared/errors.ts';
import type { DiagnosticsExport } from '../../shared/model/repair.ts';
import { stamp } from '../portability/backup.ts';

const TOP_LEVEL_TRANSIENT = new Set([
  'logs', 'diagnostics', 'Cache', 'Code Cache', 'GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache',
  'GrShaderCache', 'ShaderCache', 'Crashpad', 'lockfile', 'SingletonLock', 'SingletonCookie',
  'SingletonSocket', 'runtime.json', 'workforce.db-shm',
]);
const PARTITION_CACHES = new Set(['Cache', 'Code Cache', 'GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache']);

export async function exportCompanyData(source: string, downloads: string, now: number, signal?: AbortSignal): Promise<DiagnosticsExport> {
  if (!(await lstat(source)).isDirectory()) throw new WorkforceError('conflict', 'The data folder is not a local folder.');
  const root = await realpath(source);
  using ownership = companyOwnership(root, 'shared');
  const targetDir = await realpath(downloads).catch(async (error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    const candidate = path.join(await realpath(path.dirname(downloads)), path.basename(downloads));
    if (inside(root, candidate)) throw new Error('Downloads is inside the data folder');
    await mkdir(candidate, { mode: 0o700 });
    return realpath(candidate);
  });
  // A Downloads folder within the source would make the export archive itself.
  if (inside(root, targetDir)) throw new Error('Downloads is inside the data folder');
  const target = path.join(targetDir, `Autark-data-${stamp(now, true)}-${randomUUID()}.zip`);
  const partial = `${target}.part`;
  const zip = new ZipFile();
  const output = createWriteStream(partial, { flags: 'wx', mode: 0o600 });
  const archive = zip.outputStream as PassThrough;
  zip.on('error', (error) => archive.destroy(error));
  const writing = pipeline(archive, output, { signal });
  void writing.catch(() => undefined); // observe output failure even while we are still walking
  const walk = async (relative: string): Promise<void> => {
    for (const entry of await readdir(path.join(root, relative), { withFileTypes: true })) {
      signal?.throwIfAborted();
      if (output.destroyed) throw new Error('Could not write ZIP');
      if (!relative && TOP_LEVEL_TRANSIENT.has(entry.name)) continue;
      if (/^Partitions\/[^/]+$/.test(relative) && PARTITION_CACHES.has(entry.name)) continue;
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      const full = path.join(root, name);
      if (entry.isDirectory()) { zip.addEmptyDirectory(name); await walk(name); }
      else if (entry.isFile()) {
        // read as it is when its turn comes, its size counted while reading: yazl's addFile takes the size now and fails the
        // whole export ("file data stream has unexpected number of bytes") when a file still being written changes meanwhile
        const stats = await lstat(full);
        zip.addReadStreamLazy(name, { mtime: stats.mtime, mode: stats.mode }, (done) => {
          const file = createReadStream(full);
          file.on('error', (error) => zip.emit('error', error)); // as addFile does: a read error ends the export, never the process
          done(null, file);
        });
      }
    }
  };
  try {
    await walk('');
    zip.end();
    await writing;
    await rename(partial, target);
    return { path: target, bytes: output.bytesWritten };
  } catch (error) {
    archive.destroy();
    await writing.catch(() => undefined);
    await rm(partial, { force: true }).catch(() => undefined);
    throw error;
  }
}

function inside(root: string, dir: string): boolean {
  const relative = path.relative(root, dir);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}
