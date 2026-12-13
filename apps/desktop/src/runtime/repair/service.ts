// Repair service (23.10.2026): what the repair screen does. In repair mode (repair/server.ts – the
// runtime did not start: an upgrade problem or a crash loop) it reports the problem and the copies
// from before updates, starts normally again (Retry: the journal forgets the problem, the host
// restarts the runtime), puts a copy back as the live data (the replaced database files move to
// <data>/before-repair-<time>/, the newest KEEP_REPLACED such folders stay – safety-copies.ts –
// then restart; a copy newer than this app's schema is refused) and writes the diagnostics file.
// In normal mode (the same RPC methods on the full runtime) only state and diagnostics work.
// Owns: those four actions and the swap of the database files.
// Never: deletes the data it just replaced, touches blobs, theme.css or account homes (a
// migration changes none of them), runs a restore while the database is open (normal mode
// refuses), or counts an agent's call as the person's (the methods are owner-only).

import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { needsKeyring, type DiagnosticsExport, type RepairState, type StartProblem } from '../../shared/model/repair.ts';
import { MIN_UPGRADE_SCHEMA, OLD_FOLDER } from '../../shared/model/old-profile.ts';
import { downloadName } from '../../shared/model/autark-releases.ts';
import { exportCompanyData } from './export-data.ts';
import { listRepairReleases, repairReleaseUrl } from './releases.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Logger } from '../contracts.ts';
import type { Host } from '../host.ts';
import { SCHEMA_VERSION } from '../db/migrate.ts';
import { clearRestoredRunInitiators } from '../db/restore-copy.ts';
import { listUpgradeBackups, upgradeBackupFile } from '../db/upgrade.ts';
import { stamp } from '../portability/backup.ts';
import { writeDiagnostics } from './diagnostics.ts';
import type { BootJournal } from './journal.ts';
import { pruneReplaced, REPLACED_PREFIX } from './safety-copies.ts';

declare module '../contracts.ts' {
  interface RuntimeServices {
    /** Set only by the repair runtime (repair/server.ts): the start problem it shows. */
    repair?: RepairService;
  }
}

const DB_FILES = ['workforce.db', 'workforce.db-wal', 'workforce.db-shm'] as const;
const ONLY_REPAIR = 'This works only on the repair screen.';

export interface RepairDeps {
  dataDir: string;
  version: string;
  host: Pick<Host, 'restart' | 'openPath' | 'repairFresh' | 'repairDownloads' | 'repairRelaunch'> & Partial<Pick<Host, 'openExternal' | 'app'>>;
  journal: BootJournal;
  /** The problem of this start: set in repair mode, absent on a normal runtime. */
  problem?: StartProblem;
  now?: () => number;
  log?: Logger;
  /** A crash loop starts normally again by itself after this long (default 2 min; 0 = never). */
  autoRetryMs?: number;
}

/** 18.11.2026: a crash loop after a cold boot (three starts that the host killed for being slow) stood on the repair screen for
 *  1.5 h until someone pressed Retry – the whole company stood still. It now retries once by itself, at most twice an hour. */
export const AUTO_RETRY_MS = 120_000;
const AUTO_RETRY_MAX = 2;
const AUTO_RETRY_WINDOW_MS = 3_600_000;
const AUTO_RETRY_FILE = 'boot-auto-retry.json';

export class RepairService {
  private readonly deps: RepairDeps;
  private busy: Promise<unknown> | undefined;
  private relaunching = false;

  constructor(deps: RepairDeps) {
    this.deps = deps;
    if (deps.problem?.code === 'crash_loop' && (deps.autoRetryMs ?? AUTO_RETRY_MS) > 0) {
      const timer = setTimeout(() => { void this.autoRetry(); }, deps.autoRetryMs ?? AUTO_RETRY_MS);
      timer.unref?.();
    }
  }

  /** The crash loop's own Retry, when this hour has not used its two yet (boot-auto-retry.json: the times of the last ones). */
  private async autoRetry(): Promise<void> {
    if (this.busy || this.relaunching) return;
    const file = path.join(this.deps.dataDir, AUTO_RETRY_FILE);
    const now = (this.deps.now ?? Date.now)();
    let times: number[] = [];
    try { const read = JSON.parse(readFileSync(file, 'utf8')) as unknown; if (Array.isArray(read)) times = read.filter((n): n is number => typeof n === 'number'); } catch { /* none yet */ }
    times = times.filter((at) => now - at < AUTO_RETRY_WINDOW_MS);
    if (times.length >= AUTO_RETRY_MAX) { this.deps.log?.warn('repair: crash loop stays (two automatic retries in the last hour)', {}); return; }
    try { writeFileSync(file, `${JSON.stringify([...times, now])}
`, { mode: 0o600 }); } catch { /* the retry still runs */ }
    this.deps.log?.info('repair: automatic retry after a crash loop');
    try { await this.retry(); } catch (error) { this.deps.log?.warn('repair: automatic retry failed', { error: String(error) }); }
  }

  get active(): boolean { return this.deps.problem !== undefined; }

  state(): RepairState {
    const problem = this.deps.problem;
    const legacy = this.legacyDataFolder();
    return {
      active: this.active,
      ...(problem ? {
        problem: { ...problem, ...(legacy ? { legacyFolder: true as const } : {}), bridgeVersions: bridgeVersions(problem, !!legacy) },
        ...(legacy ? { legacyDataFolder: legacy } : {}),
        dataFolder: this.deps.dataDir,
        canStartFresh: !!this.deps.host.repairFresh,
        canExportData: !!this.deps.host.repairDownloads,
        platformAsset: !!downloadName(process.platform, process.arch),
      } : {}),
      backups: listUpgradeBackups(this.deps.dataDir),
      appSchema: SCHEMA_VERSION,
    };
  }

  /** Start normally again. Without a usable keyring the whole app starts again (only a new process asks the keyring anew), and
   *  the boot journal stays untouched: that check runs before it is opened (boot.ts). */
  retry(): Promise<{ ok: true }> {
    return this.once(async () => {
      this.assertActive();
      if (needsKeyring(this.deps.problem?.code)) {
        if (!this.deps.host.repairRelaunch) throw new WorkforceError('unavailable', 'Opening Autark again is not available here.');
        this.deps.log?.info('repair: retry requested (app relaunch)');
        await this.deps.host.repairRelaunch();
        this.relaunching = true;
        return { ok: true as const };
      }
      this.deps.journal.clearRepair();
      this.deps.log?.info('repair: retry requested');
      await this.restart();
      return { ok: true as const };
    });
  }

  /** Put copy `id` back as the live data; the replaced files stay in the returned folder. */
  restore(id: string): Promise<{ ok: true; kept: string }> {
    return this.once(async () => {
      this.assertActive();
      if (needsKeyring(this.deps.problem?.code)) throw new WorkforceError('conflict', 'Set up the system keyring before restoring data.');
      if (this.deps.problem?.code === 'device_key_unavailable') throw new WorkforceError('conflict', 'Restoring a copy does not recover the device identity key.');
      const source = typeof id === 'string' ? upgradeBackupFile(this.deps.dataDir, id) : undefined;
      if (!source) throw new WorkforceError('not_found', 'This copy is no longer there.', { details: { id } });
      const copy = listUpgradeBackups(this.deps.dataDir).find((info) => info.id === id);
      if (copy && copy.schema > SCHEMA_VERSION) {
        throw new WorkforceError('conflict', 'This copy is from a newer version of Autark and cannot be opened here. Install that version to use it.', { details: { id, schema: copy.schema, appSchema: SCHEMA_VERSION } });
      }
      const kept = path.join(this.deps.dataDir, `${REPLACED_PREFIX}${stamp(this.now(), true)}`);
      mkdirSync(kept, { recursive: true, mode: 0o700 });
      const moved: string[] = [];
      const incoming = path.join(kept, '.restoring.db');
      try {
        copyFileSync(source, incoming);
        clearRestoredRunInitiators(incoming);
        for (const name of DB_FILES) {
          const file = path.join(this.deps.dataDir, name);
          if (!existsSync(file)) continue;
          renameSync(file, path.join(kept, name));
          moved.push(name);
        }
        renameSync(incoming, path.join(this.deps.dataDir, 'workforce.db'));
      } catch (error) {
        try { rmSync(incoming, { force: true }); } catch { /* put back the live data first */ }
        // Put back what was moved; the live data stays as it was.
        for (const name of moved) { try { renameSync(path.join(kept, name), path.join(this.deps.dataDir, name)); } catch { /* reported below */ } }
        const code = (error as NodeJS.ErrnoException).code;
        throw new WorkforceError('conflict', code === 'EBUSY' || code === 'EPERM' ? 'The data is in use. Close other Autark windows and try again.' : 'The copy could not be put back. Nothing was changed.', { cause: error });
      }
      this.deps.journal.clearRepair();
      const pruned = pruneReplaced(this.deps.dataDir, kept);
      this.deps.log?.info('repair: copy restored', { id, kept: path.basename(kept), pruned });
      await this.restart();
      return { ok: true as const, kept };
    });
  }

  async releases(page: number, signal?: AbortSignal) {
    this.assertActive();
    return listRepairReleases(page, signal);
  }

  async download(version: string | null, asset: boolean): Promise<{ direct: boolean }> {
    this.assertActive();
    if (!this.deps.host.openExternal) throw new WorkforceError('unavailable', 'Could not open GitHub in your browser.');
    const page = repairReleaseUrl(version, false);
    const target = repairReleaseUrl(version, asset);
    try {
      await this.deps.host.openExternal(target);
      return { direct: target !== page };
    } catch {
      if (target !== page) {
        try { await this.deps.host.openExternal(page); return { direct: false }; } catch { /* report failure below */ }
      }
      throw new WorkforceError('unavailable', 'Could not open GitHub in your browser.');
    }
  }

  startFresh(folder: string): Promise<{ ok: true }> {
    return this.once(async () => {
      this.assertActive();
      if (folder !== this.deps.dataDir) throw new WorkforceError('bad_request', 'Confirm this company’s data folder first.');
      if (!this.deps.host.repairFresh) throw new WorkforceError('unavailable', 'Starting fresh here needs the desktop app.');
      await this.deps.host.repairFresh(this.deps.problem?.dataSchema);
      this.relaunching = true;
      return { ok: true as const };
    });
  }

  exportData(signal?: AbortSignal): Promise<DiagnosticsExport> {
    return this.once(async () => {
      this.assertActive();
      if (!this.deps.host.repairDownloads) throw new WorkforceError('unavailable', 'Exporting here needs the desktop app.');
      try {
        return await exportCompanyData(this.legacyDataFolder() ?? this.deps.dataDir, await this.deps.host.repairDownloads(), this.now(), signal);
      } catch (error) {
        this.deps.log?.warn('repair: company export failed', { error: String(error) });
        throw new WorkforceError('conflict', 'Could not save your data. Check that Downloads is available and has enough free space.');
      }
    });
  }

  private legacyDataFolder(): string | undefined {
    const { dataDir, problem } = this.deps;
    if (problem?.code !== 'migration_failed' || path.basename(dataDir) !== 'Autark' || existsSync(path.join(dataDir, 'workforce.db'))) return undefined;
    // Older versions already persisted this error before it carried a structured flag.
    if (!problem.legacyFolder && !problem.detail?.startsWith('Your data is still in the folder of the old name')) return undefined;
    const old = path.join(path.dirname(dataDir), OLD_FOLDER);
    return existsSync(path.join(old, 'workforce.db')) ? old : undefined;
  }

  /** Writes the redacted diagnostics file and shows it in the file manager (best effort). */
  async diagnostics(): Promise<DiagnosticsExport> {
    const result = writeDiagnostics({ dataDir: this.deps.dataDir, version: this.deps.version, state: this.state(), now: this.now(), sandboxOff: this.deps.host.app?.sandboxOff });
    try { await this.deps.host.openPath(result.path, true); } catch (error) { this.deps.log?.warn('diagnostics not shown', { error: String(error) }); }
    return result;
  }

  private assertActive(): void {
    if (!this.active) throw new WorkforceError('conflict', ONLY_REPAIR);
  }

  private async restart(): Promise<void> {
    if (typeof this.deps.host.restart !== 'function') throw new WorkforceError('unavailable', 'Restart Autark to continue.');
    await this.deps.host.restart();
  }

  /** One action at a time (a double click must not restore twice). */
  private once<T>(action: () => Promise<T>): Promise<T> {
    if (this.busy || this.relaunching) return Promise.reject(new WorkforceError('conflict', 'Already working on it.'));
    const run = action();
    this.busy = run;
    return run.finally(() => { this.busy = undefined; });
  }

  private now(): number { return (this.deps.now ?? Date.now)(); }
}

/** Data older than any public release, or still in the folder of the old name: v0.3.14 has the full earlier chain and moves that folder. */
function bridgeVersions(problem: StartProblem, legacy: boolean): string[] {
  if (problem.code !== 'migration_failed') return [];
  const schema = problem.dataSchema;
  const older = schema !== undefined && schema > 0 && schema < MIN_UPGRADE_SCHEMA;
  return legacy || older ? ['0.3.14'] : [];
}
