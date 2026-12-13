// Owns: moving the previous database set and promoting a verified copy under both leases.
// Both callers hold the live exclusive lease through validation and commit.
// Keep both intents through the last data sync. An unlink can precede a failed directory sync.
import { persistChanges } from '../../host/replacement-durability.ts';
import { constants, copyFileSync, mkdirSync, renameSync, statSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { companyOwnership, privateFile, requireReplacement, RESTORE_MARKER, SIDECARS, type CompanyOwnership } from '../../host/company-ownership.ts';
import { WorkforceError } from '../../shared/errors.ts';

const main = 'workforce.db';

export function replaceDatabase(owner: CompanyOwnership, kept: string, source: string,
  ...[kind, publish, finish]: ['repair', () => void, (() => void)?] | ['restore', () => void, () => void]): void {
  requireReplacement();
  const data = owner.dir;
  if (!owner.covers(data) || !owner.exclusive) throw new WorkforceError('conflict', 'Exclusive company ownership required.');
  const suffixes = SIDECARS.filter(suffix => privateFile(source + suffix));
  if (!privateFile(source) || statSync(source).size < 100 || (kind === 'repair' && suffixes.length)) {
    throw new WorkforceError('conflict', 'Incomplete database or unexpected safety copy sidecars.');
  }
  using previous = companyOwnership(kept, 'exclusive');
  kept = previous.dir;
  mkdirSync(kept, { mode: 0o700 });
  const complete = owner.beginReplacement(kept);
  const saved = previous.beginReplacement(data);
  try {
    for (const name of owner.files) renameSync(path.join(data, name), path.join(kept, name));
    // Make the original set recoverable before reusing its names.
    persistChanges([kept], [data]);
    const live = path.join(data, main);
    for (const suffix of ['', ...suffixes]) copyFileSync(source + suffix, live + suffix, constants.COPYFILE_EXCL);
    // Never let a writable SQLite open create a missing main or consume a partial set.
    for (const suffix of ['', ...SIDECARS]) {
      if (privateFile(live + suffix) !== (!suffix || suffixes.includes(suffix))) throw new Error('Incomplete database copy');
    }
    {
      using db = new DatabaseSync(live, { readOnly: true });
      if (db.prepare('PRAGMA quick_check(1)').get()?.quick_check !== 'ok') throw new Error('Invalid database copy');
    }
    finish?.();
    // SQLite may have changed either set (including sidecars) during finish.
    if (!privateFile(live)) throw new Error('Missing promoted database');
    const files = [live, ...SIDECARS.map(suffix => live + suffix).filter(privateFile)];
    persistChanges([...files, kept], [data, path.dirname(data)]);
    if (kind === 'restore') {
      unlinkSync(path.join(data, RESTORE_MARKER));
      persistChanges([], [data]);
    }
    saved();
    // Even if the final unlink loses its directory sync, readers must see complete metadata.
    publish();
    complete();
  } catch (cause) {
    throw new WorkforceError('conflict', 'Replacement interrupted. Preserve the data folder and safety copies for recovery.', { cause });
  }
}
