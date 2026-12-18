// 17.11.2026 (Noah's security look at "Only on this PC"): an account another PC takes back (the person kept it on that PC, or removed it) leaves the
// login files that were already copied here. The copy that sync wrote – <accounts>/<provider>/<account id>, named by the account's own id – loses its
// login files (auth.json, .credentials.json …) with the row, so no token stays on a PC the person did not choose. Never the home of another company's
// account, a CLI's default home (~/.codex …), a home shared with another row, or a path outside the accounts folder.
// 07.12.2026: the plans' homes are one per PC for all its companies (cli-homes.ts), so the folder's name does not say whose it
// is alone – every other company's accounts are read first, and a home one of them uses keeps its sign-in.
// Owns: which login files are removed with a dropped account. Never: removes the account row (accounts.remove does), a folder,
// or a note, and never writes into another company's data.

import { companyOwnership, REPLACING } from '../../../host/company-ownership.ts';
import { existsSync, readdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { homeKey, loginDir, loginFiles } from '../../accounts/cli-homes.ts';
import { DB_FILE } from '../../portability/backup.ts';
import { firstLogins } from '../../system/paths.ts';
import { isCompanyId, REMOVED_FILE } from '../../../shared/model/companies.ts';
import type { AppInfo } from '../../../shared/api/host-bridge.ts';
import type { Account } from '../../../shared/model/providers.ts';

type CompanyApp = Pick<AppInfo, 'dataDir' | 'companies'>;

/** Whether another company on this PC has a plan account on `home` – also true when its accounts cannot be read. */
function usedByAnotherCompany(app: CompanyApp, home: string, leases: DisposableStack): boolean {
  const info = app.companies;
  if (!info) return false;
  try {
    // The UI list omits absent folders and swallows enumeration errors. A
    // secondary company can be between renames with only its marker visible.
    const folders = [info.first];
    for (const entry of readdirSync(info.dir, { withFileTypes: true })) {
      if (entry.name.endsWith(REPLACING)) return true;
      if (isCompanyId(entry.name) && (entry.isDirectory() || entry.isSymbolicLink())) folders.push(path.join(info.dir, entry.name));
    }
    for (const folder of folders) {
      if (path.resolve(folder) === path.resolve(app.dataDir)) continue;
      leases.use(companyOwnership(folder, 'shared'));
      if (existsSync(path.join(folder, REMOVED_FILE))) continue;
      using db = new DatabaseSync(path.join(folder, DB_FILE), { readOnly: true });
      if (db.prepare("SELECT home FROM accounts WHERE auth = 'cli' AND home IS NOT NULL").all().some(row => homeKey(String(row.home)) === homeKey(home))) return true;
    }
    return false;
  } catch {
    return true; // missing DB, lock conflict or unreadable accounts: keep the sign-in
  }
}

/** What goes with a dropped account on this PC: its own login files, unless another company here is signed in with that home. */
export function droppedLoginFiles(app: CompanyApp | undefined, accounts: string, account: Pick<Account, 'id' | 'provider' | 'auth' | 'home'>, others: ReadonlyArray<Pick<Account, 'id' | 'home'>>, leases?: DisposableStack): string[] {
  using local = leases ? undefined : new DisposableStack();
  const files = ownLoginFiles(accounts, account, others);
  return files.length && app && usedByAnotherCompany(app, account.home!, leases ?? local!) ? [] : files;
}

/** The login files this PC wrote for `account` when it arrived by sync (its own folder in the accounts folder), else none. */
export function ownLoginFiles(accounts: string, account: Pick<Account, 'id' | 'provider' | 'auth' | 'home'>, others: ReadonlyArray<Pick<Account, 'id' | 'home'>>, platform: NodeJS.Platform = process.platform): string[] {
  if (account.auth !== 'cli' || !account.home || !/^[\w-]{1,100}$/.test(account.id) || !/^[\w-]{1,40}$/.test(account.provider)) return [];
  const own = [accounts, firstLogins(accounts)].flatMap((root) => (root ? [path.join(root, account.provider, account.id)] : [])).find((dir) => homeKey(dir) === homeKey(account.home!));
  if (!own) return []; // a default home, another company's folder, a path of the person's own
  if (others.some((other) => other.id !== account.id && other.home && homeKey(other.home) === homeKey(own))) return []; // another row here uses the same login
  const dir = loginDir({ provider: account.provider, home: own })!; // AF-024: Gemini CLI keeps them in .gemini
  return loginFiles(account.provider, platform).map((name) => path.join(dir, name));
}

/** Removes those files (each one alone; a missing file is fine). Resolves to how many were removed or already gone. */
export async function removeLoginFiles(files: readonly string[]): Promise<number> {
  let gone = 0;
  for (const file of files) {
    try { await rm(file, { force: true }); gone++; } catch { /* the sign-in stays; the row is gone anyway */ }
  }
  return gone;
}
