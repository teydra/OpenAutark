// 17.11.2026 (Noah's security look at "Only on this PC"): an account another PC takes back (the person kept it on that PC, or removed it) leaves the
// login files that were already copied here. The copy that sync wrote – <accounts>/<provider>/<account id>, named by the account's own id – loses its
// login files (auth.json, .credentials.json …) with the row, so no token stays on a PC the person did not choose. Never the home of another company's
// account, a CLI's default home (~/.codex …), a home shared with another row, or a path outside the accounts folder.
// 07.12.2026: the plans' homes are one per PC for all its companies (cli-homes.ts), so the folder's name does not say whose it
// is alone – every other company's accounts are read first, and a home one of them uses keeps its sign-in.
// 18.12.2026: and only a copy this PC's record names as made by sync for this company's person alone (accounts/home-access.ts):
// rows say who uses a home now, not whose the sign-in in it was.
// 25.12.2026: also the sign-out of a plan whose program is not on this device (a phone has no Codex unless it was fetched, but the login came over
// from the PC): nothing else removes the file there, and the login sync reads one still there as a new sign-in.
// Owns: which login files are removed with a dropped account, and how a home's login is ended without its program. Never: removes the account row (accounts.remove does), a folder,
// or a note, and never writes into another company's data.

import { rm } from 'node:fs/promises';
import path from 'node:path';
import { loginDir, loginFiles } from '../../accounts/cli-homes.ts';
import { homeKey, usedByAnotherCompany } from '../../accounts/company-homes.ts';
import { exclusiveHome } from '../../accounts/home-access.ts';
import { loginStores } from '../../system/paths.ts';
import type { AppInfo } from '../../../shared/api/host-bridge.ts';
import type { Account } from '../../../shared/model/providers.ts';

type CompanyApp = Pick<AppInfo, 'dataDir' | 'companies'>;

/** What goes with a dropped account on this PC: its own login files, unless another company here is signed in with that home. */
export function droppedLoginFiles(app: CompanyApp | undefined, accounts: string, account: Pick<Account, 'id' | 'provider' | 'auth' | 'home'>, others: ReadonlyArray<Pick<Account, 'id' | 'home'>>, leases?: DisposableStack, given = false): string[] {
  using local = leases ? undefined : new DisposableStack();
  const files = ownLoginFiles(accounts, account, others);
  if (!files.length || !app?.companies) return files;
  // When the whole PC changes hands, even a local sign-in leaves, but never one that is shared or whose owner is unclear.
  const owner = exclusiveHome(app, account.home!);
  return owner && (given || owner.synced) && !usedByAnotherCompany(app, account.home!, leases ?? local!) ? files : [];
}

/** The login files this PC wrote for `account` when it arrived by sync (its own folder in the accounts folder), else none. */
export function ownLoginFiles(accounts: string, account: Pick<Account, 'id' | 'provider' | 'auth' | 'home'>, others: ReadonlyArray<Pick<Account, 'id' | 'home'>>, platform: NodeJS.Platform = process.platform): string[] {
  if (account.auth !== 'cli' || !account.home || !/^[\w-]{1,100}$/.test(account.id) || !/^[\w-]{1,40}$/.test(account.provider)) return [];
  const own = loginStores(accounts).map((root) => path.join(root, account.provider, account.id)).find((dir) => homeKey(dir) === homeKey(account.home!));
  if (!own) return []; // a default home, another company's folder, a path of the person's own
  if (others.some((other) => other.id !== account.id && other.home && homeKey(other.home) === homeKey(own))) return []; // another row here uses the same login
  const dir = loginDir({ provider: account.provider, home: own })!; // AF-024: Gemini CLI keeps them in .gemini
  return loginFiles(account.provider, platform).map((name) => path.join(dir, name));
}

/** Ends the login in a plan's own home as its program would: its login files go. A CLI's default home stays as it is. False: a file is still there. */
export async function endLogin(account: Pick<Account, 'provider' | 'home'>): Promise<boolean> {
  if (!account.home) return true;
  const files = loginFiles(account.provider).map((name) => path.join(loginDir(account)!, name));
  return await removeLoginFiles(files) === files.length;
}

/** Removes those files (each one alone; a missing file is fine). Resolves to how many were removed or already gone. */
export async function removeLoginFiles(files: readonly string[]): Promise<number> {
  let gone = 0;
  for (const file of files) {
    try { await rm(file, { force: true }); gone++; } catch { /* the sign-in stays; the row is gone anyway */ }
  }
  return gone;
}
