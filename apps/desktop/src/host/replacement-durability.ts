// Owns: syncing replacement files first, then directory entries from the leaves up.
// Only visit explicitly changed trees. Never follow links into unrelated data.
// Windows flushes only a handle that may write (fsync on one opened 'r' fails with EPERM, for files and folders alike), so
// there both are opened 'r+'; nothing is written through it.
import { chmodSync, closeSync, fsyncSync, lstatSync, openSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const FLAGS = process.platform === 'win32' ? 'r+' : 'r';

function flush(target: string): void {
  const fd = openSync(target, FLAGS);
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

function sync(target: string): void {
  try { flush(target); } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    const stat = lstatSync(target);
    // A file copied with its read-only mark cannot be opened for writing on Windows: the mark is off for the flush alone.
    if (process.platform !== 'win32' || (code !== 'EPERM' && code !== 'EACCES') || !stat.isFile() || stat.mode & 0o200) throw error;
    chmodSync(target, 0o666);
    try { flush(target); } finally { chmodSync(target, stat.mode); }
  }
}

export function persistChanges(trees: string[], directories: string[] = []): void {
  const parents = new Set(directories.map(dir => path.resolve(dir)));
  function visit(target: string): void {
    const stat = lstatSync(target);
    if (stat.isDirectory()) {
      parents.add(target);
      for (const name of readdirSync(target)) visit(path.join(target, name));
    } else if (stat.isFile()) sync(target);
    else if (!stat.isSymbolicLink()) throw new Error('Unsupported replacement entry');
  }
  for (const tree of trees) {
    const target = path.resolve(tree);
    visit(target);
    parents.add(path.dirname(target));
  }
  for (const dir of [...parents].sort((a, b) => b.length - a.length)) sync(dir);
}

// Publish only after the replacement data is durable, under the live intent.
// A failed write or sync must interrupt replacement, including journal updates.
export function persistCompletion(file: string, value: object): void {
  const temp = file + '.replacing';
  writeFileSync(temp, JSON.stringify(value) + '\n', { flag: 'wx', mode: 0o600, flush: true });
  renameSync(temp, file);
  persistChanges([], [path.dirname(file)]);
}
