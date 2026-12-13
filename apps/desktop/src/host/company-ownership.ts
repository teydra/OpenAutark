// Owns: one persistent SQLite lock file beside each company folder. Neither restoring
// entries nor swapping the whole folder moves it. Never unlink it on release:
// another process may already have it open. SQLite drops locks on process exit.
import { lstatSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { WorkforceError } from '../shared/errors.ts';

export function companyOwnership(dataDir: string, mode: 'shared' | 'exclusive') {
  let lock: DatabaseSync | undefined;
  try {
    // A profile may briefly be absent during a whole-folder swap.
    const absolute = path.resolve(dataDir);
    const dir = lstatSync(absolute, { throwIfNoEntry: false })
      ? realpathSync(absolute)
      : path.join(realpathSync(path.dirname(absolute)), path.basename(absolute));
    const file = path.join(path.dirname(dir), `.${path.basename(dir)}.workforce-lock`);
    for (const candidate of [file, path.join(dir, 'workforce.db')]) {
      const stat = lstatSync(candidate, { throwIfNoEntry: false });
      if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new Error('Expected a private regular file');
    }
    lock = new DatabaseSync(file, { timeout: 0 });
    // WAL permits readers during BEGIN EXCLUSIVE. This empty lock database
    // must use rollback journaling. BEGIN alone takes no shared lock.
    lock.exec(mode === 'exclusive' ? 'BEGIN EXCLUSIVE' : 'BEGIN; SELECT count(*) FROM sqlite_schema');
    if (lock.prepare('PRAGMA journal_mode').get()?.journal_mode !== 'delete') throw new Error('Unexpected lock journal mode');
    const held = lock;
    return {
      covers: (folder: string) => held.isTransaction && realpathSync(folder) === dir,
      close: () => held[Symbol.dispose](),
      [Symbol.dispose]: () => held[Symbol.dispose](),
    };
  } catch (cause) {
    lock?.close();
    throw new WorkforceError('conflict', 'Cannot lock company data. Close other Autark processes and try again.', { cause });
  }
}

export type CompanyOwnership = ReturnType<typeof companyOwnership>;
