// Owns: company leases, replacement policy and persistent interruption markers.
// SQLite drops process locks on exit. The separate intent file survives both exit
// and renaming the entire profile. Never unlink the lock database on release.
import { closeSync, fsyncSync, lstatSync, mkdirSync, openSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { WorkforceError } from '../shared/errors.ts';

// No deployed mechanism can exclude older clients that ignore the lease.
// Keep this closed in shipped builds, independently of command line and environment.
export const replacementPolicy = {
  verified: () => false,
};

export function replacementEnabled(): boolean {
  return process.platform !== 'win32' && replacementPolicy.verified();
}

export function requireReplacement(): void {
  if (!replacementEnabled()) {
    throw new WorkforceError('conflict', 'Replacement disabled until exclusive access by all clients is verified.');
  }
}

export const RESTORE_MARKER = 'restore-from.json';
export const SIDECARS = ['-wal', '-shm', '-journal'];
const COMPANY_FILES = ['workforce.db', ...SIDECARS.map(suffix => 'workforce.db' + suffix)];
export const REPLACING = '.workforce-replacing';

export function privateFile(file: string): boolean {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new WorkforceError('conflict', 'Expected a private regular database file.');
  return !!stat;
}

function canonical(folder: string): string {
  const absolute = path.resolve(folder);
  return lstatSync(absolute, { throwIfNoEntry: false })
    ? realpathSync.native(absolute)
    : path.join(realpathSync.native(path.dirname(absolute)), path.basename(absolute));
}

function syncParent(file: string): void {
  if (process.platform === 'win32') return; // Node cannot fsync a directory on Windows.
  const fd = openSync(path.dirname(file), 'r');
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

// A first run may need the parent, but must take ownership before creating
// even the folder itself (e.g. generating a headless key between renames).
export function startupOwnership(dataDir: string) {
  mkdirSync(path.dirname(path.resolve(dataDir)), { recursive: true, mode: 0o700 });
  const lease = companyOwnership(dataDir, 'shared');
  try {
    if (privateFile(path.join(dataDir, RESTORE_MARKER))) requireReplacement();
    return lease;
  } catch (error) {
    lease.close();
    throw error;
  }
}

export function companyOwnership(dataDir: string, mode: 'shared' | 'exclusive') {
  let lock: DatabaseSync | undefined;
  try {
    const dir = canonical(dataDir);
    const base = path.join(path.dirname(dir), '.' + path.basename(dir));
    const file = base + '.workforce-lock';
    const marker = base + REPLACING;
    privateFile(file);
    for (const suffix of SIDECARS) privateFile(file + suffix);
    lock = new DatabaseSync(file, { timeout: 0 });
    // WAL permits readers during BEGIN EXCLUSIVE. BEGIN alone takes no shared lock.
    lock.exec(mode === 'exclusive' ? 'BEGIN EXCLUSIVE' : 'BEGIN; SELECT count(*) FROM sqlite_schema');
    if (lock.prepare('PRAGMA journal_mode').get()?.journal_mode !== 'delete' || canonical(dataDir) !== dir) throw new Error('Unstable company lock');
    // Check only AFTER taking the lease. Even an empty or malformed marker vetoes access.
    const files = COMPANY_FILES.filter(name => privateFile(path.join(dir, name)));
    if (lstatSync(marker, { throwIfNoEntry: false }) || (files.length && files[0] !== COMPANY_FILES[0])) {
      throw new WorkforceError('conflict', 'Incomplete company data. Preserve the folder and safety copies for recovery before opening it.');
    }
    const held = lock;
    return {
      dir,
      files,
      exclusive: mode === 'exclusive',
      covers: (folder: string) => held.isTransaction && canonical(folder) === dir,
      // Deliberately no automatic cleanup. Only a known complete set may commit.
      beginReplacement(destination: string) {
        requireReplacement();
        if (mode !== 'exclusive' || !held.isTransaction) throw new Error('Exclusive company ownership required');
        writeFileSync(marker, JSON.stringify({ dir, destination: canonical(destination), files }), { flag: 'wx', mode: 0o600, flush: true });
        syncParent(marker);
        return () => {
          if (!held.isTransaction) throw new Error('Company ownership lost');
          unlinkSync(marker);
          syncParent(marker);
        };
      },
      close: () => held[Symbol.dispose](),
      [Symbol.dispose]: () => held[Symbol.dispose](),
    };
  } catch (cause) {
    lock?.close();
    if (cause instanceof WorkforceError) throw cause;
    throw new WorkforceError('conflict', 'Cannot lock company data. Close other Autark processes and try again.', { cause });
  }
}

export type CompanyOwnership = ReturnType<typeof companyOwnership>;
