// Whether another company folder on this PC is a raw copy of this company (a folder copied by hand; an import makes a new
// device id, portability/restore.ts). A copy keeps the device id, the marks of the native sessions (managed_paths) and the
// agents' folders, and shares the logins: each of the two then takes the other's sessions for its own, and neither knows
// which ones the other is still bound to. So while one is there, or cannot be ruled out, none of them may be swept
// (agents/session-sweep.ts).
// Owns: that answer. Never: writes into another company, or takes an unreadable one for a different one.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { companyOwnership } from '../../host/company-ownership.ts';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { REMOVED_FILE } from '../../shared/model/companies.ts';
import { DB_FILE } from '../portability/backup.ts';
import { otherCompanies } from './company-homes.ts';

/** The device id a company's database holds for this PC, read under its lease: a running company shares it, only a
 * replacement excludes it. Undefined: a removed company, or one that never ran. Throws when it cannot be read. */
function deviceOf(folder: string): string | undefined {
  using _lease = companyOwnership(folder, 'shared');
  if (existsSync(path.join(folder, REMOVED_FILE)) || !existsSync(path.join(folder, DB_FILE))) return undefined;
  using db = new DatabaseSync(path.join(folder, DB_FILE), { readOnly: true, timeout: 250 });
  const row = db.prepare('SELECT id FROM devices WHERE self = 1 LIMIT 1').get();
  return row ? String(row.id) : undefined;
}

/** Why this company (device id `device`) may have a raw copy beside it, in words for the log; undefined: it has none. A start
 * without `companies` (headless, a test profile) sees no others and needs none: its logins lie in its own data folder
 * (root/profiles.ts profileLogins), so a copy of that folder has homes of its own, and ownHome leaves out the original's. */
export function copyBeside(app: Pick<AppInfo, 'dataDir' | 'companies'>, device: string): string | undefined {
  let at = 'the companies here';
  try {
    for (const folder of otherCompanies(app)) {
      at = path.basename(folder);
      const other = deviceOf(folder);
      if (other !== undefined && (!device || other === device)) return `${at} has the same device id: one is a copy of the other`;
    }
    return undefined;
  } catch (error) {
    return `${at} cannot be read and may be a copy: ${error instanceof Error ? error.message : String(error)}`;
  }
}
