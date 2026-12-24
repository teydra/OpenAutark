// Portability: backup = a copy of the data folder (backup.ts) and restore = open one as a new company beside this one, which
// stays as it is (24.12.2026, company.ts importCompany).
// Owns: the entry points behind system.backup/restore/restoreStatus/restartRuntime.
// Never: changes this company's data for a restore.

import path from 'node:path';
import { WorkforceError } from '../../shared/errors.ts';
import type { RestoreStatus } from '../../shared/model/restore.ts';
import type { RuntimeServices } from '../contracts.ts';
import { MANIFEST_FILE, createBackup, inBackupArea, isInside } from './backup.ts';
import { importCompany } from './company.ts';
import { restoreStatusOf } from './restore.ts';

export interface PortabilityDeps {
  services: () => RuntimeServices;
}

export class Portability {
  private readonly deps: PortabilityDeps;
  private backingUp: Promise<unknown> | undefined;

  constructor(deps: PortabilityDeps) {
    this.deps = deps;
  }

  /** A copy of the data folder (default <data>/backups/<yyyy-mm-dd-hhmm>/); one at a time. */
  async backup(dir?: string): Promise<{ path: string; bytes: number }> {
    if (this.backingUp) throw new WorkforceError('conflict', 'A backup is already running.');
    const s = this.deps.services();
    const run = createBackup({ db: s.db, paths: s.paths, now: s.clock.now(), log: s.log, dir });
    this.backingUp = run;
    try {
      const result = await run;
      return { path: result.path, bytes: result.bytes };
    } finally {
      this.backingUp = undefined;
    }
  }

  /** Opens a backup folder (or its manifest.json) as a new company; its id. */
  async restore(target: string): Promise<{ ok: true; id: string }> {
    const s = this.deps.services();
    const folder = path.basename(target) === MANIFEST_FILE ? path.dirname(target) : path.resolve(target);
    if (isInside(folder, s.paths.data) && !inBackupArea(folder, s.paths.data)) throw new WorkforceError('bad_request', 'Choose a backup outside the data folder.');
    return importCompany(s, folder);
  }
}

/** system.restoreStatus: the backup this company was opened from, and whether the app can restart itself. */
export function restoreStatus(s: Pick<RuntimeServices, 'paths' | 'host'>): RestoreStatus {
  return restoreStatusOf(s.paths.data, typeof s.host.restart === 'function');
}

/** system.restartRuntime: the host stops this runtime and starts it again (the calendar's reconnect uses it). */
export async function restartRuntime(s: Pick<RuntimeServices, 'host' | 'log'>): Promise<{ ok: true }> {
  if (typeof s.host.restart !== 'function') throw new WorkforceError('unavailable', 'This runtime cannot restart itself. Restart Autark by hand.');
  s.log.info('restart requested');
  await s.host.restart();
  return { ok: true };
}
