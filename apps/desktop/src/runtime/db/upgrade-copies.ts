// The pre-update copies on disk: <data>/backups/pre-upgrade/<version>-s<schema>.db, each with its .json manifest (split off
// upgrade.ts 25.12.2026, 3.1.8). Pruning keeps the newest KEEP_BACKUPS copies and always the newest clean (not partial) one –
// the real rollback point a released version can open.
// Owns: their folder, manifests, list and pruning, the room a copy needs. Never: makes a copy (upgrade.ts, later-copy.ts),
// counts one without its database file and manifest, deletes the newest clean one.

import { closeSync, existsSync, fsyncSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { UpgradeBackupInfo } from '../../shared/model/repair.ts';
import type { Logger } from '../contracts.ts';
import { fileSize } from './held-copy.ts';
import { SCHEMA_VERSION } from './migrate.ts';

/** How many pre-update copies stay (each is a full copy of the database). */
export const KEEP_BACKUPS = 2;
/** Room left on the disk after the copy, on top of its own size. */
const SPARE_BYTES = 64 * 1024 * 1024;

/** What making, listing and pruning a copy needs to know of a start. */
export interface CopyOptions {
  /** The database file (<data>/workforce.db). */
  file: string;
  dataDir: string;
  /** This app's version (names the copy). */
  version: string;
  now?: () => number;
  /** Free bytes on the disk of `dir`; undefined = unknown (the copy is tried anyway). */
  freeBytes?: (dir: string) => number | undefined;
  keep?: number;
  log?: Logger;
}

export function backupDir(dataDir: string): string {
  return path.join(dataDir, 'backups', 'pre-upgrade');
}

/** An error's first line, short enough for a log. */
export function message(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).split('\n')[0].slice(0, 300);
}

function defaultFree(dir: string): number | undefined {
  try { const stats = statfsSync(dir); return Number(stats.bavail) * Number(stats.bsize); } catch { return undefined; }
}

function readManifest(file: string): UpgradeBackupInfo | undefined {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8')) as Partial<UpgradeBackupInfo>;
    if (typeof value.id !== 'string' || typeof value.appVersion !== 'string' || typeof value.schema !== 'number' || typeof value.createdAt !== 'number') return undefined;
    return {
      id: value.id, appVersion: value.appVersion, schema: value.schema, bytes: Number(value.bytes) || 0, createdAt: value.createdAt,
      ...(typeof value.migratedAt === 'number' ? { migratedAt: value.migratedAt } : {}),
      ...(value.partial === true ? { partial: true as const } : {}),
    };
  } catch {
    return undefined;
  }
}

export function writeManifest(dataDir: string, info: UpgradeBackupInfo): void {
  const file = path.join(backupDir(dataDir), `${info.id}.json`);
  writeFlushed(file, `${JSON.stringify({ ...info, targetSchema: SCHEMA_VERSION }, null, 2)}\n`);
}

/** Written whole or not at all, and on the disk when this returns: what comes next may rely on it, also after a power cut. */
export function writeFlushed(file: string, text: string): void {
  const handle = openSync(`${file}.part`, 'w', 0o600);
  try {
    writeFileSync(handle, text);
    fsyncSync(handle);
  } finally { closeSync(handle); }
  renameSync(`${file}.part`, file);
  if (process.platform === 'win32') return; // no flush of a folder there; NTFS journals the rename
  const folder = openSync(path.dirname(file), 'r');
  try { fsyncSync(folder); } finally { closeSync(folder); }
}

/** The pre-update copies whose database file exists, newest first. */
export function listUpgradeBackups(dataDir: string): UpgradeBackupInfo[] {
  const dir = backupDir(dataDir);
  let names: string[];
  try { names = readdirSync(dir); } catch { return []; }
  const list: UpgradeBackupInfo[] = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const info = readManifest(path.join(dir, name));
    if (info && info.id === name.slice(0, -5) && existsSync(path.join(dir, `${info.id}.db`))) list.push(info);
  }
  return list.sort((a, b) => b.createdAt - a.createdAt || b.schema - a.schema);
}

/** The database file of copy `id` (validated: one of listUpgradeBackups). */
export function upgradeBackupFile(dataDir: string, id: string): string | undefined {
  return listUpgradeBackups(dataDir).some((info) => info.id === id) ? path.join(backupDir(dataDir), `${id}.db`) : undefined;
}

/** The free bytes a copy of `bytes` asks for. */
const roomFor = (bytes: number): number => bytes * 1.1 + SPARE_BYTES;
export const roomForMb = (bytes: number): number => Math.ceil(roomFor(bytes) / 1048576);

/** Throws when the disk has no room for `bytes` more: by default a copy of the database with its WAL folded in. */
export function needRoom(options: CopyOptions, dir: string, bytes = fileSize(options.file) + fileSize(`${options.file}-wal`)): void {
  const free = (options.freeBytes ?? defaultFree)(dir);
  if (free !== undefined && free < roomFor(bytes)) throw new Error(`not enough free disk space (about ${roomForMb(bytes)} MB needed, ${Math.floor(free / 1048576)} MB free)`);
}

/** Keeps the newest `keep` copies, always `current`, and always the newest clean copy (the real rollback point). */
export function pruneBackups(dataDir: string, keep: number, current: string): void {
  const dir = backupDir(dataDir);
  const list = listUpgradeBackups(dataDir);
  const clean = list.find((info) => !info.partial)?.id;
  let kept = 0;
  for (const info of list) {
    if (info.id === current || info.id === clean || kept < keep - 1) { if (info.id !== current) kept++; continue; }
    rmSync(path.join(dir, `${info.id}.db`), { force: true });
    rmSync(path.join(dir, `${info.id}.json`), { force: true });
  }
}
