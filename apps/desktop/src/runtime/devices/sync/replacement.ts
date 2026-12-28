// The last comparison before replacing a data file and the local copy of an uncertain first scan.
// Owns: a verified backup under the local backups folder. Never: decides which version wins or sends bytes.

import { createHash } from 'node:crypto';
import { constants, copyFileSync, lstatSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { RuntimeServices } from '../../contracts.ts';
import type { Seen } from '../files/index.ts';
import { SHA256 } from '../basics.ts';
import type { Local } from './first-look.ts';

export function replacement(s: RuntimeServices, current: (rel: string) => Local | undefined) {
  /** Whether the file changed here since `mine` was stored (a save while its pull ran): told by its bytes, not its times. */
  const changedHere = (rel: string, file: string, mine: Seen | undefined): boolean => {
    if (current(rel)?.sha !== mine?.sha) return true;
    let now = '';
    try { if (lstatSync(file).isFile()) now = createHash('sha256').update(readFileSync(file)).digest('hex'); } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error;
    }
    return now !== (mine?.sha ?? '');
  };

  // There is no trustworthy timestamp for an unobserved file after an interruption.
  // Keep the losing bytes outside all synced trees, also on a deletion. A failed
  // backup blocks the operation; on retry only an identical copy is good enough.
  const preserve = (rel: string, file: string) => {
    const entry = current(rel);
    if (!entry?.uncertain || !entry.sha) return;
    if (!SHA256.test(entry.sha) || !lstatSync(file).isFile()) throw new Error('not a regular first scan file');
    let dir = s.paths.data;
    const parts = rel.split('/');
    const name = parts.pop()!;
    for (const part of ['backups', 'sync-recovery', entry.sha, ...parts]) {
      dir = path.join(dir, part);
      if (!lstatSync(dir, { throwIfNoEntry: false })) mkdirSync(dir, { mode: 0o700 });
      if (!lstatSync(dir).isDirectory()) throw new Error('not a recovery directory');
    }
    const target = path.join(dir, name);
    if (!lstatSync(target, { throwIfNoEntry: false })) copyFileSync(file, target, constants.COPYFILE_EXCL);
    if (!lstatSync(target).isFile() || createHash('sha256').update(readFileSync(target)).digest('hex') !== entry.sha) {
      throw new Error('could not verify first scan backup');
    }
    if (changedHere(rel, file, entry)) throw new Error('file changed during first scan backup');
    s.log.warn('interrupted sync: kept the local file under backups/sync-recovery', { rel, sha: entry.sha });
  };

  return { changedHere, preserve };
}
