// Which company each folder on this PC holds: its company key's public part (kv 'company'/'key'), read from the folder's
// own database read-only under a shared lease – for the companies that follow between the person's own PCs (profile-pc.ts).
// Owns: that read. Never: writes a folder, opens a running company's key store, or returns more than the public key.
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { companyOwnership } from '../../host/company-ownership.ts';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { DB_FILE } from '../portability/backup.ts';
import { companyFolder, listCompanies } from '../root/companies.ts';

type App = Pick<AppInfo, 'dataDir' | 'companies'>;

/** The company key a folder holds, or undefined: none yet, or unreadable now. */
export function storedKey(dir: string): string | undefined {
  try {
    using lease = companyOwnership(dir, 'shared'); void lease;
    using db = new DatabaseSync(path.join(dir, DB_FILE), { readOnly: true, timeout: 1000 });
    const row = db.prepare("SELECT value FROM kv WHERE ns = 'company' AND key = 'key'").get();
    const pub = row ? (JSON.parse(String(row.value)) as { pub?: unknown } | null)?.pub : undefined;
    return typeof pub === 'string' && pub ? pub : undefined;
  } catch { return undefined; }
}

/** The companies on this PC (a removed one not) by folder, each with the key it holds; `current`: this company's own, read by its runtime. */
export function keysHere(app: App, current: string | undefined, read: (dir: string) => string | undefined = storedKey): Array<{ folder: string; key?: string }> {
  return listCompanies(app).map((entry) => {
    const dir = companyFolder(app, entry.id)!;
    const key = entry.current ? current : read(dir);
    return { folder: entry.folder, ...(key ? { key } : {}) };
  });
}
