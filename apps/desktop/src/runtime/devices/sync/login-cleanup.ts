// 17.11.2026 (Noah's security look at "Only on this PC"): an account another PC takes back (the person kept it on that PC, or removed it) leaves the
// login files that were already copied here. The copy that sync wrote – <accounts>/<provider>/<account id>, named by the account's own id – loses its
// login files (auth.json, .credentials.json …) with the row, so no token stays on a PC the person did not choose. Never the home of another company's
// account, a CLI's default home (~/.codex …), a home shared with another row, or a path outside the accounts folder.
// 07.12.2026: the plans' homes are one per PC for all its companies (cli-homes.ts), so the folder's name does not say whose it
// is alone – every other company's accounts are read first, and a home one of them uses keeps its sign-in.
// 18.12.2026: and only a copy this PC's record names as made by sync for this company's person alone (accounts/home-access.ts):
// rows say who uses a home now, not whose the sign-in in it was.
// Owns: which login files are removed with a dropped account. Never: removes a folder,
// or a note, and never writes into another company's data.

import { lstatSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import type { RuntimeServices } from '../../contracts.ts';
import { KvRepo } from '../../store/kv.ts';
import { Feed } from './feed.ts';
import { loginDir, loginFiles } from '../../accounts/cli-homes.ts';
import { homeKey, usedByAnotherCompany } from '../../accounts/company-homes.ts';
import { exclusiveHome } from '../../accounts/home-access.ts';
import { loginStores } from '../../system/paths.ts';
import type { AppInfo } from '../../../shared/api/host-bridge.ts';
import type { Account } from '../../../shared/model/providers.ts';

type CompanyApp = Pick<AppInfo, 'dataDir' | 'companies'>;

type Plan = Pick<Account, 'id' | 'provider' | 'auth' | 'home'>;
type Others = ReadonlyArray<Pick<Account, 'id' | 'home'>>;

/** Local provenance suffices to record intent. Other companies may be unreadable until a later pull. */
function managedLogin(app: CompanyApp | undefined, accounts: string, account: Plan, others: Others) {
  if (!app?.companies || !account.home) return;
  const files = ownLoginFiles(accounts, account, others);
  if (!files.length) return;
  const kept = exclusiveHome(app, account.home);
  if (!kept?.synced) return;
  const [person, allowed] = [...kept.users][0]; // exclusiveHome proved exactly one
  return { files, person, allowed };
}

function removableLogin(app: CompanyApp | undefined, accounts: string, account: Plan, others: Others, leases: DisposableStack) {
  const copy = managedLogin(app, accounts, account, others);
  if (copy && app && account.home && !usedByAnotherCompany(app, account.home, leases)) return copy;
}

export function droppedLoginFiles(app: CompanyApp | undefined, accounts: string, account: Plan, others: Others, leases?: DisposableStack): string[] {
  using local = leases ? undefined : new DisposableStack();
  return removableLogin(app, accounts, account, others, leases ?? local!)?.files ?? [];
}

/** The login files this PC wrote for `account` when it arrived by sync (its own folder in the accounts folder), else none. */
export function ownLoginFiles(accounts: string, account: Plan, others: Others, platform: NodeJS.Platform = process.platform): string[] {
  if (account.auth !== 'cli' || !account.home || !/^[\w-]{1,100}$/.test(account.id) || !/^[\w-]{1,40}$/.test(account.provider)) return [];
  const own = loginStores(accounts).map((root) => path.join(root, account.provider, account.id)).find((dir) => homeKey(dir) === homeKey(account.home!));
  if (!own) return []; // a default home, another company's folder, a path of the person's own
  if (others.some((other) => other.id !== account.id && other.home && homeKey(other.home) === homeKey(own))) return []; // another row here uses the same login
  const dir = loginDir({ provider: account.provider, home: own })!; // AF-024: Gemini CLI keeps them in .gemini
  return loginFiles(account.provider, platform).map((name) => path.join(dir, name));
}

const CLEANUP = 'sync.loginCleanup';
type Pending = {
  peer: string;
  seq: number;
  person: string;
  provider: Account['provider'];
  home: string;
  stamps: Record<string, string | null | undefined>;
};

/** Never inspect login contents. A missing file, an unknown file and an unchanged regular file are distinct. */
function stamp(file: string): string | null | undefined {
  try {
    const stat = lstatSync(file, { bigint: true, throwIfNoEntry: false });
    if (!stat) return null;
    if (stat.isFile() && stat.nlink === 1n && stat.ino) return [stat.dev, stat.ino, stat.ctimeNs, stat.mtimeNs, stat.size].join('/');
  } catch { /* unknown */ }
  return undefined;
}

function removeOne(file: string, expected: string | null | undefined): boolean {
  const current = stamp(file);
  if (current === null) return true;
  if (!current || current !== expected) return false;
  try { unlinkSync(file); } catch { return false; }
  return stamp(file) === null;
}

export function removeLoginFiles(files: readonly string[], stamps?: Pending['stamps']): number {
  return files.filter((file) => removeOne(file, stamps ? stamps[file] : stamp(file))).length;
}

/** Capture the copy before cancellation can yield. Only local metadata survives the account row. */
export function withdrawLogin(s: RuntimeServices, id: string, peer: string, feed: Feed, seq: number | undefined, keep: () => void): Promise<void> | undefined {
  const account = s.accounts.get(id);
  if (!account?.home) return;
  let copy: ReturnType<typeof managedLogin>;
  try {
    copy = managedLogin(s.host?.app, s.paths.accounts, account, s.accounts.list());
  } catch { s.log.warn('login ownership unknown', { id }); }
  if (!copy) return;
  const { person, files } = copy;
  const { provider, home } = account;
  const stamps = Object.fromEntries(files.map((file) => [file, stamp(file)]));
  let value: Pending | undefined;
  return s.accounts.remove(id, {
    synced: true,
    commit: (remove) => s.db.tx(() => {
      // Cancellation yielded. A changed row must go through version selection again.
      if (s.accounts.get(id)?.home !== home || feed.get('accounts', id)?.seq !== seq) throw new Error('account changed during withdrawal');
      // Preserve the incoming version first. The row deletion trigger advances it locally.
      keep();
      value = { peer, seq: feed.get('accounts', id)!.seq, person, provider, home, stamps };
      new KvRepo(s.db).set(CLEANUP, id, value, s.clock.now());
      remove();
    }),
  }).then(() => {
    if (value) retryLogins(s, [{ key: id, value }]);
  });
}

/** Snapshot before the reconnect pull. Never retry a new failure in that same pull. */
export function pendingLogins(s: RuntimeServices, peer: string) {
  return new KvRepo(s.db).list<Pending>(CLEANUP).filter(({ value }) => value?.peer === peer);
}

export function retryLogins(s: RuntimeServices, pending: Array<{ key: string; value: Pending }>): void {
  const app = s.host?.app;
  if (!app?.companies || !pending.length) return;
  const kv = new KvRepo(s.db);
  const feed = new Feed(s.db, () => s.clock.now());
  for (const { key: id, value } of pending) {
    try {
      const line = feed.get('accounts', id);
      // A fresh private-plan update can advance the tombstone while the same withdrawal stands.
      if (!line?.gone || s.accounts.get(id) || kv.get<Pending>(CLEANUP, id)?.seq !== value.seq) continue;
      const { home, person, provider, stamps } = value;
      using leases = new DisposableStack();
      const copy = removableLogin(app, s.paths.accounts, { id, home, provider, auth: 'cli' }, s.accounts.list(), leases);
      if (!copy || copy.person !== person || copy.allowed !== false) continue;
      if (copy.files.length !== Object.keys(stamps).length || !copy.files.every((file) => Object.hasOwn(stamps, file))) continue;
      if (removeLoginFiles(copy.files, stamps) === copy.files.length) kv.delete(CLEANUP, id);
    } catch { s.log.warn('login cleanup still pending', { id }); }
  }
}
