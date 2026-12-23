// Which company each folder on this PC holds: its company key's public part (kv 'company'/'key'), read from the folder's
// own database read-only under a shared lease – for the companies the person's other devices offer and add (company-offers.ts).
// A database that cannot be read right now (busy, its lease taken) is told apart from one without a key: nothing is added
// then, instead of making a second copy.
// Owns: that read. Never: writes into a company's folder, opens a running company's key store, or returns more than the
// public key.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { companyOwnership } from '../../host/company-ownership.ts';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { DB_FILE } from '../portability/backup.ts';
import { companyFolder, listCompanies } from '../root/companies.ts';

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
