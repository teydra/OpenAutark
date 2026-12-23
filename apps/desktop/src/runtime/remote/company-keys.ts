// Which company each folder on this PC holds: its company key's public part (kv 'company'/'key'), read from the folder's
// own database read-only under a shared lease – for the companies the person's other devices offer and add (company-offers.ts) –,
// and whose a folder is that does not run: its own person's name.
// A database that cannot be read right now (busy, its lease taken) is told apart from one without a key: nothing is added
// then, instead of making a second copy.
// Owns: those reads and when two names are one person's. Never: writes into a company's folder, opens a running company's key
// store, or returns more than the public key and that name.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { companyOwnership } from '../../host/company-ownership.ts';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { Db } from '../db/database.ts';
import { userEntries } from '../numbers/entries.ts';
import { selfNumbers } from '../numbers/store.ts';
import { DB_FILE } from '../portability/backup.ts';
import { companyFolder, listCompanies } from '../root/companies.ts';
import { nameOf } from '../root/person.ts';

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

/** Two companies' names for a person that mean the same one. */
export const sameName = (name: string): string => name.trim().toLowerCase().replace(/\s+/g, ' ');

/** The name of the company's own person on this PC as its runtime would say it (numbers); undefined: nobody yet, or not to be read now. */
export function storedPerson(dir: string): string | undefined {
  const file = path.join(dir, DB_FILE);
  const name = nameOf(dir);
  if (name === undefined || !existsSync(file)) return undefined;
  let db: Db | undefined;
  try {
    db = new Db(file, { readonly: true });
    const self = selfNumbers(db)?.user;
    return self === undefined ? undefined : userEntries(db, name, self).find((entry) => entry.n === self)?.name.trim() || undefined;
  } catch { return undefined; } finally { db?.close(); }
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
