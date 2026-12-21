// Which company each folder on this PC holds: its company key's public part (kv 'company'/'key'), read from the folder's
// own database read-only under a shared lease – for the companies that follow between the person's own PCs (profile-pc.ts).
// A database that cannot be read right now (busy, its lease taken) is told apart from one without a key: a follow then
// waits for the next link-up instead of making a second copy. And which companies the person took off this PC
// (companies.remove, "only this device"): their keys stay in a list beside the folders, so a company removed here never
// comes back by itself from the person's other PC – only an explicit join of it here takes its key off the list again.
// Owns: that read and the list of removed keys. Never: writes into a company's folder, opens a running company's key store,
// or returns more than the public key.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { companyOwnership } from '../../host/company-ownership.ts';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { DB_FILE } from '../portability/backup.ts';
import { companyFolder, listCompanies } from '../root/companies.ts';
import { writeAtomic } from '../root/text-doc.ts';

type App = Pick<AppInfo, 'dataDir' | 'companies'>;
/** A folder's key; undefined – it holds none (yet); null – it has a database that cannot be read now. */
export type KeyRead = string | undefined | null;

/** The company key a folder holds: undefined without a database or a key in it, null while its database cannot be read. */
export function storedKey(dir: string): KeyRead {
  const file = path.join(dir, DB_FILE);
  if (!existsSync(file)) return undefined;
  try {
    using lease = companyOwnership(dir, 'shared'); void lease;
    using db = new DatabaseSync(file, { readOnly: true, timeout: 1000 });
    const row = db.prepare("SELECT value FROM kv WHERE ns = 'company' AND key = 'key'").get();
    const pub = row ? (JSON.parse(String(row.value)) as { pub?: unknown } | null)?.pub : undefined;
    return typeof pub === 'string' && pub ? pub : undefined;
  } catch { return null; }
}

/**
 * The companies on this PC (a removed one not) by folder, each with the key it holds; `current`: this company's own, read
 * by its runtime; `unreadable`: its database could not be read now, so what it holds is unknown.
 */
export function keysHere(app: App, current: string | undefined, read: (dir: string) => KeyRead = storedKey): Array<{ folder: string; key?: string; unreadable?: true }> {
  return listCompanies(app).map((entry) => {
    const key = entry.current ? current : read(companyFolder(app, entry.id)!);
    return { folder: entry.folder, ...(key ? { key } : key === null ? { unreadable: true as const } : {}) };
  });
}

/** Beside the company folders, once per PC: the keys of the companies the person removed here. */
export const REMOVED_KEYS_FILE = '.removed-companies.json';
const REMOVED_MAX = 200;
const removedFile = (app: App) => (app.companies ? path.join(app.companies.dir, REMOVED_KEYS_FILE) : undefined);

/** The keys of the companies the person took off this PC (none without a companies folder, or an unreadable list). */
export function removedKeys(app: App): string[] {
  const file = removedFile(app);
  try {
    const list: unknown = file ? JSON.parse(readFileSync(file, 'utf8')) : [];
    return Array.isArray(list) ? list.filter((key): key is string => typeof key === 'string' && key.length > 0 && key.length <= 100) : [];
  } catch { return []; }
}

function writeRemoved(app: App, keys: string[]): void {
  const file = removedFile(app);
  if (file) writeAtomic(file, `${JSON.stringify(keys.slice(-REMOVED_MAX))}\n`);
}

/** The person removed the company of `key` here: it is held from now on, as if its folder still were here. */
export function rememberRemoved(app: App, key: string): void {
  const keys = removedKeys(app);
  if (!keys.includes(key)) writeRemoved(app, [...keys, key]);
}

/** The person joined the company of `key` here again themselves: it is no longer kept out. */
export function forgetRemoved(app: App, key: string): void {
  const keys = removedKeys(app);
  if (keys.includes(key)) writeRemoved(app, keys.filter((other) => other !== key));
}
