// Restore in place = put a backup back over a company's data. Since 24.12.2026 nothing in the app starts one (a backup opens as a
// new company beside the others, new-company.ts) and host/company-ownership.ts replacementPolicy keeps it closed. Two steps:
// stageRestore notes it (a marker file in the data folder) and
// applyPendingRestore applies it at the next start, BEFORE the database is opened (compose/lifecycle.ts
// restoreAtStart). Every entry the backup carries replaces the live one, which moves aside into
// <data>/before-restore-<time>/ (nothing is deleted); settings.json, theme.css, agents/ and memory/ always move aside, so the
// backup's own (or, without one, the defaults – an older backup's settings rows move into the file at the start) apply;
// workspace-skills/ goes back to
// <workspace>/skills and workspace-agent-skills/<slug>/ to <workspace>/agents/<slug>/skills (the agents' skills folders
// there move aside first). This PC's own identity and keys
// are carried over from the database that was live (machine-bound.ts), so a restore on another PC keeps that
// PC's identity; where none was live the backup's
// own are dropped and that start makes new ones. An export's secrets.csv never goes into the data folder.
// The outcome lands in restore-result.json (system.restoreStatus); interrupted swaps stay marked for recovery.
// Owns: the marker, the swap and the result file. Never: runs while the database is open, or retries a failed
// restore at every start (a failed marker is renamed to restore-failed.json).

import { persistChanges, persistCompletion } from '../../host/replacement-durability.ts';
import { replaceDatabase } from '../db/replacement.ts';
import { companyOwnership, privateFile, REPLACING, RESTORE_FORMAT, RESTORE_MARKER, requireReplacement } from '../../host/company-ownership.ts';
import { USER_HOME_FILE } from '../../host/user-home.ts';
import { START_FILE } from '../onboarding/start-attempt.ts';
import { cpSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { WorkforceError } from '../../shared/errors.ts';
import type { RestoreStatus } from '../../shared/model/restore.ts';
import type { Logger } from '../contracts.ts';
import { LOCAL_PROFILE_FILE } from '../../shared/model/companies.ts';
import { AGENT_SKILLS, DB_FILE, EXPORT_SECRETS, MACHINE_KEY_FILE, MANIFEST_FILE, WORKSPACE_SKILLS, checkBackup, stamp } from './backup.ts';
import { carryOver, forgetBound, newSyncFeed } from './machine-bound.ts';

export { RESTORE_MARKER };
const RESTORE_FAILED = 'restore-failed.json';
export const RESULT_FILE = 'restore-result.json';
const MARKER_FORMAT = RESTORE_FORMAT;
/**
 * Always moved aside: the database files, the settings, the look, the agent folders and the memory tree (the backup's copies
 * come back; a backup from before the folders gets them written from its database at the start). The mark of a folder that is
 * not set up yet goes too and never comes back: with the backup's data in, the folder is a company. So does the file of a
 * Start that broke off: it speaks of the rows that were here before.
 */
const ALWAYS = ['settings.json', 'theme.css', 'agents', 'memory', USER_HOME_FILE, START_FILE];
/** Backup entries that are not data-folder entries (the manifest, the workspace's and its agents' skills, a v2 backup's own skills
 *  layout) or never put back (another PC's runtime.key, in a backup made before it was left out; an export's readable secrets). */
export const NOT_DATA: ReadonlySet<string> = new Set([MANIFEST_FILE, WORKSPACE_SKILLS, AGENT_SKILLS, 'skills', MACHINE_KEY_FILE, EXPORT_SECRETS]);

interface Marker { format: typeof MARKER_FORMAT; version: 1; path: string; stagedAt: number }
interface Result { ok: boolean; at: number; from: string; backupAt?: number; error?: string; reentry?: NonNullable<RestoreStatus['last']>['reentry'] }

/** Writes the marker (atomically) after the caller checked the backup folder. */
export function stageRestore(dataDir: string, folder: string, now: number): void {
  requireReplacement();
  using lease = companyOwnership(dataDir, 'shared');
  const marker: Marker = { format: MARKER_FORMAT, version: 1, path: path.resolve(folder), stagedAt: now };
  const file = path.join(dataDir, RESTORE_MARKER);
  writeFileSync(`${file}.part`, `${JSON.stringify(marker, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${file}.part`, file);
}

/** True when a restore waits for this start. */
export function restorePending(dataDir: string): boolean {
  return privateFile(path.join(dataDir, RESTORE_MARKER));
}

/** The staged restore, or undefined when none waits or the marker is unreadable. */
export function stagedRestore(dataDir: string): { path: string; stagedAt: number } | undefined {
  try {
    const marker = JSON.parse(readFileSync(path.join(dataDir, RESTORE_MARKER), 'utf8')) as Partial<Marker>;
    if (marker?.format !== MARKER_FORMAT || typeof marker.path !== 'string') return undefined;
    return { path: marker.path, stagedAt: typeof marker.stagedAt === 'number' ? marker.stagedAt : 0 };
  } catch {
    return undefined;
  }
}

/** system.restoreStatus: the backup this company was opened from (or the last restore an older version applied or refused), and whether the app can restart itself. */
export function restoreStatusOf(dataDir: string, canRestart: boolean): RestoreStatus {
  let last: Result | undefined;
  try {
    // A prepared result is not visible until the live intent is gone.
    using lease = companyOwnership(dataDir, 'shared');
    last = JSON.parse(readFileSync(path.join(lease.dir, RESULT_FILE), 'utf8')) as Result;
  } catch { last = undefined; }
  return {
    ...(last && typeof last.at === 'number' ? { last: { ok: last.ok === true, at: last.at, from: String(last.from ?? ''), ...(last.backupAt ? { backupAt: last.backupAt } : {}), ...(last.error ? { error: last.error } : {}), ...(last.reentry ? { reentry: last.reentry } : {}) } } : {}),
    canRestart,
  };
}

function writeResult(dataDir: string, result: Result): void {
  try { writeFileSync(path.join(dataDir, RESULT_FILE), `${JSON.stringify(result, null, 2)}\n`); } catch { /* best effort */ }
}

function fail(dataDir: string, log: Logger, error: unknown, at: number, from = ''): false {
  const message = error instanceof Error ? error.message : String(error);
  log.error('staged restore not applied', { error: message });
  writeResult(dataDir, { ok: false, at, from, error: message });
  renameSync(path.join(dataDir, RESTORE_MARKER), path.join(dataDir, RESTORE_FAILED));
  return false;
}

export interface ApplyOptions {
  /** Names the fallback folder (default: wall clock – no Clock exists this early). */
  now?: number;
  /** The workspace the backup's workspace-skills/ go back to. */
  workspace?: string;
}

function present(file: string): boolean {
  return !!lstatSync(file, { throwIfNoEntry: false });
}

// Refuse a partial copy even if the copier returned without an error.
export function verifyCopy(source: string, target: string): void {
  const from = lstatSync(source);
  const to = lstatSync(target);
  if (from.isDirectory() && to.isDirectory()) {
    for (const name of readdirSync(source)) verifyCopy(path.join(source, name), path.join(target, name));
  } else if (from.isSymbolicLink() && to.isSymbolicLink() && readlinkSync(source) === readlinkSync(target)) return;
  else if (!from.isFile() || !to.isFile() || from.size !== to.size) throw new Error('Incomplete restore copy');
}

/** True when a staged restore was applied (the caller then opens the restored database). */
export function applyPendingRestore(dataDir: string, log: Logger, options: ApplyOptions = {}): boolean {
  const now = options.now ?? Date.now();
  if (!restorePending(dataDir)) return false;
  requireReplacement();
  using ownership = companyOwnership(dataDir, 'exclusive');
  dataDir = ownership.dir;
  const markerFile = path.join(dataDir, RESTORE_MARKER);
  if (!privateFile(markerFile)) return false;
  let folder = '';
  let backupAt = 0;
  try {
    const marker = JSON.parse(readFileSync(markerFile, 'utf8')) as Partial<Marker>;
    if (marker?.format !== MARKER_FORMAT || typeof marker.path !== 'string' || !path.isAbsolute(marker.path)) throw new WorkforceError('bad_request', 'The restore marker is invalid.');
    folder = marker.path;
  } catch (error) {
    return fail(dataDir, log, error, now, folder);
  }
  using source = companyOwnership(folder, 'exclusive');
  folder = source.dir;
  try {
    backupAt = checkBackup(folder).createdAt;
  } catch (error) {
    return fail(dataDir, log, error, now, folder);
  }

  const fallback = path.join(dataDir, `before-restore-${stamp(now, true)}`);
  const contents = readdirSync(folder);
  const sharedSkills = contents.includes(WORKSPACE_SKILLS);
  const agentSkills = contents.includes(AGENT_SKILLS);
  if (!options.workspace && (sharedSkills || agentSkills)) {
    throw new WorkforceError('conflict', 'Restore requires a workspace for the backed-up skills.');
  }
  const entries = contents.filter(name => ![LOCAL_PROFILE_FILE, USER_HOME_FILE, START_FILE].includes(name.toLowerCase()) && !NOT_DATA.has(name) && !source.files.includes(name));
  if (entries.some(name => name.endsWith('.workforce-lock') || name.endsWith(REPLACING) ||
      name.startsWith('before-') || [RESTORE_MARKER, RESULT_FILE, 'backups'].includes(name))) {
    throw new WorkforceError('conflict', 'Backup contains reserved recovery entries.');
  }
  const replaced = new Set([...ALWAYS, ...entries]);
  const skills = options.workspace ? path.join(options.workspace, 'skills') : undefined;
  const agents = options.workspace ? path.join(options.workspace, 'agents') : undefined;
  const carried = path.join(folder, AGENT_SKILLS);
  const publish = () => persistCompletion(path.join(dataDir, RESULT_FILE), { ok: true, at: now, from: folder, backupAt });
  replaceDatabase(ownership, fallback, path.join(folder, DB_FILE), 'restore', publish, () => {
    const copies: string[] = [];
    const directories: string[] = [];
    function copy(from: string, to: string, preserveTimestamps = false): void {
      // cpSync may create several missing ancestors in an imported workspace.
      let parent = path.dirname(path.resolve(to));
      while (!lstatSync(parent, { throwIfNoEntry: false })) {
        parent = path.dirname(parent);
        directories.push(parent);
      }
      cpSync(from, to, { recursive: true, verbatimSymlinks: true, preserveTimestamps });
      verifyCopy(from, to);
      copies.push(to);
    }
    for (const name of replaced) {
      if (!present(path.join(dataDir, name))) continue;
      renameSync(path.join(dataDir, name), path.join(fallback, name));
    }
    for (const name of entries) {
      copy(path.join(folder, name), path.join(dataDir, name), true);
    }
    if (skills && sharedSkills) {
      if (present(skills)) renameSync(skills, path.join(fallback, WORKSPACE_SKILLS));
      copy(path.join(folder, WORKSPACE_SKILLS), skills);
    }
    if (agents && agentSkills) {
      for (const slug of present(agents) ? readdirSync(agents) : []) {
        if (!present(path.join(agents, slug, 'skills'))) continue;
        mkdirSync(path.join(fallback, AGENT_SKILLS), { recursive: true });
        directories.push(path.join(agents, slug));
        renameSync(path.join(agents, slug, 'skills'), path.join(fallback, AGENT_SKILLS, slug));
      }
      for (const slug of readdirSync(carried)) {
        copy(path.join(carried, slug), path.join(agents, slug, 'skills'));
      }
    }

    {
      using restored = new DatabaseSync(path.join(dataDir, DB_FILE));
      restored.exec('SELECT count(*) FROM sqlite_schema');
      if (ownership.files.length) carryOver(restored, path.join(fallback, DB_FILE));
      else forgetBound(restored);
      newSyncFeed(restored);
    }
    persistChanges(copies, directories);
  });
  log.info('staged restore applied', { from: folder, previous: fallback });
  return true;
}
