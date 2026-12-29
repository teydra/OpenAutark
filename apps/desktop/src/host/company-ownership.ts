// Owns: company leases, replacement policy and persistent interruption markers.
// SQLite drops process locks on exit. The separate intent file survives both exit
// and renaming the entire profile. Never unlink the lock database on release.
import { lstatSync, mkdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { persistChanges } from './replacement-durability.ts';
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
export const RESTORE_FORMAT = 'workforce-restore';
export const SIDECARS = ['-wal', '-shm', '-journal'];
const COMPANY_FILES = ['workforce.db', ...SIDECARS.map(suffix => 'workforce.db' + suffix)];
export const REPLACING = '.workforce-replacing';

export function privateFile(file: string): boolean {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new WorkforceError('conflict', 'Expected a private regular database file.');
  return !!stat;
}

/** SQLite's own number for what went wrong, without its finer half; undefined: another kind of error. */
export const sqliteCode = (error: unknown): number | undefined => {
  const code = (error as { errcode?: unknown } | null)?.errcode;
  return typeof code === 'number' ? code & 0xff : undefined;
};

function canonical(folder: string): string {
  const absolute = path.resolve(folder);
  return lstatSync(absolute, { throwIfNoEntry: false })
    ? realpathSync.native(absolute)
    : path.join(realpathSync.native(path.dirname(absolute)), path.basename(absolute));
}

/**
 * The staged marker opens a backup in a folder made for it (portability/new-company.ts). That replaces nothing, so it does
 * not need the policy above; that the folder holds no database is checked there, under the exclusive lease, when the data
 * goes in. Any other marker, an unreadable one too, is a replacement.
 */
export function opensNewCompany(dataDir: string): boolean {
  try {
    const marker = JSON.parse(readFileSync(path.join(dataDir, RESTORE_MARKER), 'utf8')) as { format?: unknown; version?: unknown; into?: unknown } | null;
    return marker?.format === RESTORE_FORMAT && marker.version === 1 && marker.into === 'new';
  } catch {
    return false;
  }
}

// A first run may need the parent, but must take ownership before creating
// even the folder itself (e.g. generating a headless key between renames).
export function startupOwnership(dataDir: string) {
  mkdirSync(path.dirname(path.resolve(dataDir)), { recursive: true, mode: 0o700 });
  const lease = companyOwnership(dataDir, 'shared');
  try {
    if (privateFile(path.join(dataDir, RESTORE_MARKER)) && !opensNewCompany(dataDir)) requireReplacement();
    return lease;
  } catch (error) {
    lease.close();
    throw error;
  }
}

/**
 * How long to wait before the next try for a lock: half of `ms` to one and a half times it. Two that ask for the exclusive
 * lock at the same moment refuse each other, and with equal pauses they meet again at every try (measured 29.12.2026: 20
 * of 20 tries on a free machine, until both gave up).
 */
export const apart = (ms: number): number => Math.round(ms * (0.5 + Math.random()));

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
        persistChanges([], [path.dirname(marker)]);
        return () => {
          if (!held.isTransaction) throw new Error('Company ownership lost');
          unlinkSync(marker);
          persistChanges([], [path.dirname(marker)]);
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
