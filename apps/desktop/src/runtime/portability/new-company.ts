// A backup opens as a company of its own beside the running one (24.12.2026): Settings › About › Restore and "+" › Import a
// company (company.ts) both stage it here, and the new company's first start puts the data in before its database opens
// (compose/lifecycle.ts restoreAtStart). Nothing is replaced: a folder made for this that holds no database cannot be open in
// any client, so this path has its own narrow condition instead of the replacement policy (host/company-ownership.ts). That
// condition is checked under the exclusive lease when the data goes in; with a database there it refuses and touches nothing.
// The database goes in last and under another name (workforce.db.part), is checked, cut loose from the original
// (machine-bound.ts detachCopy) and only then renamed, so a start that died in between begins again from the backup and half
// a company never opens. The marker says how far it got: 'staged' = copy, 'ready' = only the rename and the tidying are left.
// The copy begins with its agents' work stopped (agents/work-stop.ts, why 'restored'): the original may run beside it, and
// nothing may act twice before the person presses Start.
// Owns: the marker of a new company, the check before staging, the copy and its error. Never: writes into the backup folder
// (not even a lock file), touches a folder with a database, or logs a value from the backup.

import { chmodSync, closeSync, copyFileSync, cpSync, lstatSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CREATING_FILE } from '../../host/company-folder.ts';
import { companyOwnership, opensNewCompany, privateFile, REPLACING, RESTORE_FORMAT, RESTORE_MARKER, SIDECARS } from '../../host/company-ownership.ts';
import { persistChanges, persistCompletion } from '../../host/replacement-durability.ts';
import { removeHome, USER_HOME_FILE } from '../../host/user-home.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { stripJsonc } from '../../shared/jsonc.ts';
import { LOCAL_PROFILE_FILE, RUNTIME_FILE } from '../../shared/model/companies.ts';
import { isElectronProfileEntry } from '../../shared/model/electron-profile.ts';
import type { WorkStopState } from '../../shared/model/work-stop.ts';
import type { Logger } from '../contracts.ts';
import { START_FILE } from '../onboarding/start-attempt.ts';
import { AGENT_SKILLS, DB_FILE, WORKSPACE_SKILLS, checkBackup, isInside } from './backup.ts';
import { detachCopy, newSyncFeed } from './machine-bound.ts';
import { NOT_DATA, RESULT_FILE, verifyCopy } from './restore.ts';

/** What the original's own starts and window wrote about themselves; the new company's start has written its own by now. */
const START_FILES = new Set([CREATING_FILE, RUNTIME_FILE, LOCAL_PROFILE_FILE, USER_HOME_FILE, START_FILE, 'boot.json', 'boot-auto-retry.json', 'next-due.json', 'run-state.json', 'launcher.json', 'window-state.json', 'wake.json']);
const NAME_MARK = ' (backup)';
const NAME_MAX = 80;

type Phase = 'staged' | 'ready';
type Reentry = ReturnType<typeof detachCopy>;
interface Marker { format: typeof RESTORE_FORMAT; version: 1; into: 'new'; path: string; stagedAt: number; phase: Phase; reentry?: Reentry }

/** The staged backup could not be opened: the start notice says so (repair/journal.ts) instead of opening an empty company. */
export class BackupNotOpened extends WorkforceError {
  constructor(cause: unknown) {
    super('conflict', cause instanceof Error ? cause.message : String(cause), { cause });
  }
}

const exists = (file: string): boolean => !!lstatSync(file, { throwIfNoEntry: false });

/** Complete by its manifest, and its database is as long as its own header says: a cut or foreign file is refused before a folder is made. */
export function checkSnapshot(folder: string): { createdAt: number } {
  const manifest = checkBackup(folder);
  const damaged = () => new WorkforceError('bad_request', 'The database in this backup is damaged. Choose another backup.');
  const file = path.join(folder, DB_FILE);
  const head = Buffer.alloc(100);
  const fd = openSync(file, 'r');
  try { if (readSync(fd, head, 0, 100, 0) !== 100) throw damaged(); } finally { closeSync(fd); }
  if (head.toString('latin1', 0, 16) !== 'SQLite format 3\0') throw damaged();
  const page = head.readUInt16BE(16);
  if (statSync(file).size < (page === 1 ? 65_536 : page) * head.readUInt32BE(28)) throw damaged();
  // A snapshot is one file. A filled journal beside it means someone opened and changed it since.
  if (SIDECARS.some((suffix) => suffix !== '-shm' && (statSync(file + suffix, { throwIfNoEntry: false })?.size ?? 0) > 0)) {
    throw new WorkforceError('bad_request', 'The database in this backup was changed after the backup was made. Choose another backup.');
  }
  return { createdAt: manifest.createdAt };
}

function writeMarker(dataDir: string, marker: Marker): void {
  const file = path.join(dataDir, RESTORE_MARKER);
  writeFileSync(`${file}.part`, `${JSON.stringify(marker, null, 2)}\n`, { mode: 0o600 });
  persistChanges([`${file}.part`]);
  renameSync(`${file}.part`, file);
  persistChanges([], [dataDir]);
}

function readMarker(dataDir: string): Marker {
  const marker = JSON.parse(readFileSync(path.join(dataDir, RESTORE_MARKER), 'utf8')) as Partial<Marker>;
  if (typeof marker.path !== 'string' || !path.isAbsolute(marker.path)) throw new WorkforceError('bad_request', 'The note about the backup to open is invalid.');
  return { format: RESTORE_FORMAT, version: 1, into: 'new', path: marker.path, stagedAt: Number(marker.stagedAt) || 0, phase: marker.phase === 'ready' ? 'ready' : 'staged', ...(marker.reentry ? { reentry: marker.reentry } : {}) };
}

/** Notes in the empty folder `dataDir`, just made for it, that its first start opens the backup `folder`. */
export function stageNewCompany(dataDir: string, folder: string, now: number): void {
  using lease = companyOwnership(dataDir, 'exclusive');
  if (readdirSync(lease.dir).length) throw new WorkforceError('conflict', 'A backup opens only in a new, empty folder.');
  writeMarker(lease.dir, { format: RESTORE_FORMAT, version: 1, into: 'new', path: path.resolve(folder), stagedAt: now, phase: 'staged' });
}

/** True when this start opens a backup as a new company. */
export function newCompanyPending(dataDir: string): boolean {
  return privateFile(path.join(dataDir, RESTORE_MARKER)) && opensNewCompany(dataDir);
}

/** The copy says in its name that it is one, so two companies of the same name are told apart. The app puts the comments back when it writes the file. */
function markName(file: string): void {
  if (!exists(file)) return;
  let settings: { profile?: { company?: unknown } } | null;
  try { settings = JSON.parse(stripJsonc(readFileSync(file, 'utf8'))); } catch { return; } // unreadable settings stay as they are: the app's start says so and uses its defaults
  const name = typeof settings?.profile?.company === 'string' ? settings.profile.company.trim() : '';
  if (!settings?.profile || !name || name.endsWith(NAME_MARK)) return;
  settings.profile.company = name.slice(0, NAME_MAX - NAME_MARK.length).trimEnd() + NAME_MARK;
  writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`);
}

/** Checks the copied database, cuts it loose from the original and stops its agents' work until the person presses Start. */
function prepareDatabase(file: string, now: number): Reentry {
  using db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = DELETE'); // one file, so the rename takes all of it
  const check = db.prepare('PRAGMA quick_check(1)').get() as { quick_check?: unknown } | undefined;
  if (check?.quick_check !== 'ok') throw new WorkforceError('bad_request', 'The database in this backup is damaged.');
  const reentry = detachCopy(db, now);
  newSyncFeed(db);
  const waiting: WorkStopState = { stopped: true, at: now, stoppedRuns: 0, why: 'restored' };
  db.prepare("INSERT OR REPLACE INTO kv (ns, key, value, updated_at) VALUES ('work', 'stop', ?, ?)").run(JSON.stringify(waiting), now);
  return reentry;
}

export interface OpenOptions {
  now?: number;
  /** The new company's workspace, inside its data folder: the backup's skills go there. */
  workspace: string;
}

/** Puts the staged backup into this new company's folder; true when it did. Throws BackupNotOpened, with the marker kept, when it cannot. */
export function openAsNewCompany(dataDir: string, log: Logger, options: OpenOptions): boolean {
  if (!newCompanyPending(dataDir)) return false;
  const now = options.now ?? Date.now();
  try {
    using lease = companyOwnership(dataDir, 'exclusive');
    const dir = lease.dir;
    const live = path.join(dir, DB_FILE);
    const part = `${live}.part`;
    let marker = readMarker(dir);
    if (!(marker.phase === 'ready' && lease.files.length === 1 && !exists(part))) {
      if (lease.files.length) throw new WorkforceError('conflict', 'This folder already holds a company. Nothing in it was changed.');
      marker = { ...marker, phase: 'staged' };
      writeMarker(dir, marker);
      const reentry = copyIn(marker.path, dir, part, workspaceIn(options.workspace, dataDir, dir), now);
      marker = { ...marker, phase: 'ready', reentry };
      writeMarker(dir, marker);
      if ([live, ...SIDECARS.map((suffix) => live + suffix)].some(exists)) throw new WorkforceError('conflict', 'This folder already holds a company. Nothing in it was changed.');
      removeHome(dir); // with its data in, the folder is a company: nothing may say that it is not set up yet
      renameSync(part, live);
      persistChanges([], [dir]);
    }
    // The data is in; what is left also runs when the start before died right here.
    rmSync(path.join(dir, `${RESULT_FILE}.replacing`), { force: true });
    persistCompletion(path.join(dir, RESULT_FILE), { ok: true, at: now, from: marker.path, ...(marker.reentry ? { reentry: marker.reentry } : {}) });
    rmSync(path.join(dir, RESTORE_MARKER));
    persistChanges([], [dir]);
    log.info('backup opened as a new company', { from: marker.path });
    return true;
  } catch (error) {
    log.error('backup not opened as a new company', { error: error instanceof Error ? error.message : String(error) });
    throw new BackupNotOpened(error);
  }
}

/** The workspace inside `dir`, the folder's true path: `dataDir` may name the same folder through a link or a short Windows name (RUNNER~1). */
function workspaceIn(workspace: string, dataDir: string, dir: string): string {
  if (!isInside(workspace, dataDir)) throw new WorkforceError('conflict', 'The new company needs a workspace of its own.');
  return path.join(dir, path.relative(path.resolve(dataDir), path.resolve(workspace)));
}

/** A backup kept read-only must not make a read-only company: its owner may write every copied file and folder. */
function ownerWritable(entry: string): void {
  const info = lstatSync(entry);
  if (info.isSymbolicLink()) return;
  if (!(info.mode & 0o200)) chmodSync(entry, (info.mode & 0o777) | 0o200);
  if (info.isDirectory()) for (const name of readdirSync(entry)) ownerWritable(path.join(entry, name));
}

/** The backup's files, then its database as `part`. What an interrupted start left of them goes first. An older backup can carry a folder of Chromium's; the new window may hold its own open. */
function copyIn(folder: string, dir: string, part: string, workspace: string, now: number): Reentry {
  if (!exists(folder)) throw new WorkforceError('not_found', 'The backup folder is not there any more. Connect its drive or put the folder back, then try again.');
  checkSnapshot(folder);
  const contents = readdirSync(folder);
  const database = new Set([DB_FILE, ...SIDECARS.map((suffix) => DB_FILE + suffix)]);
  const entries = contents.filter((name) => !NOT_DATA.has(name) && !database.has(name) && !START_FILES.has(name.toLowerCase()) && !isElectronProfileEntry(name));
  if (entries.some((name) => name.endsWith('.workforce-lock') || name.endsWith(REPLACING) || name.startsWith('before-')
    || name.startsWith(DB_FILE) || [RESTORE_MARKER, RESULT_FILE, 'backups', 'workspace'].includes(name))) {
    throw new WorkforceError('conflict', 'The backup contains entries that are not part of one.');
  }
  const copies: string[] = [];
  const parents = new Set<string>([dir]);
  const copy = (from: string, to: string): void => {
    for (let parent = path.dirname(to); parent !== dir && isInside(parent, dir); parent = path.dirname(parent)) parents.add(parent);
    if (exists(to)) ownerWritable(to); // left by an interrupted start, maybe read-only like its backup: such a folder cannot be emptied
    rmSync(to, { recursive: true, force: true });
    cpSync(from, to, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
    verifyCopy(from, to);
    ownerWritable(to);
    copies.push(to);
  };
  for (const name of entries) copy(path.join(folder, name), path.join(dir, name));
  if (contents.includes(WORKSPACE_SKILLS)) copy(path.join(folder, WORKSPACE_SKILLS), path.join(workspace, 'skills'));
  if (contents.includes(AGENT_SKILLS)) {
    for (const slug of readdirSync(path.join(folder, AGENT_SKILLS))) copy(path.join(folder, AGENT_SKILLS, slug), path.join(workspace, 'agents', slug, 'skills'));
  }
  markName(path.join(dir, 'settings.json'));
  for (const suffix of ['', ...SIDECARS]) rmSync(part + suffix, { force: true });
  copyFileSync(path.join(folder, DB_FILE), part);
  verifyCopy(path.join(folder, DB_FILE), part);
  chmodSync(part, 0o600);
  const reentry = prepareDatabase(part, now);
  persistChanges([...copies, part], [...parents]);
  return reentry;
}
