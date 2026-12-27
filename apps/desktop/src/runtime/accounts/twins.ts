// One login, one plan (21.11.2026, owner: "Hier werden die Accounts doppelt angezeigt"): two plan rows of one provider and one
// e-mail whose homes do not name different logins (as cli-homes.ts oneLogin – two workspaces of one e-mail stay two) are the
// same login twice. That happens when a shared plan's row reaches a PC after the person signed in there again (its login
// had not come), or when a row came before its e-mail was known (devices/sync/tables.ts takes a row of a login the PC has
// only by its e-mail). One row stays: a shared one before one kept on this PC, then the older, then the lower id – the same
// choice on every PC –, on the home that holds the newest login of them. The other rows go on this PC only (`twinOf` on
// account.removed: the sync (devices/sync/engine.ts) sends no removal for it, so no linked PC loses its own row of that login – a row that comes
// again finds its login here and is not taken, tables.ts).
// Owns: which rows are twins, which one stays, and merging them. Never: deletes a home or a login file, returns a token.

import type { Account } from '../../shared/model/providers.ts';
import type { Logger } from '../contracts.ts';
import { loginDir, loginFiles, ownHomes, planWho, whoIn } from './cli-homes.ts';
import { loginIn } from './login-file.ts';

/** What a row's home holds: whose login (undefined: the file does not say) and the login's own time (0: none). */
export interface HomeLogin { who?: string; at: number }

/** That of the home `account` runs on now. */
export function heldLogin(account: Account, env: NodeJS.ProcessEnv, homeDir: string): HomeLogin {
  const dir = loginDir(account, env, homeDir);
  const file = loginFiles(account.provider)[0];
  if (!dir || !file) return { at: 0 };
  const who = planWho(account, env, homeDir) ?? whoIn(account.provider, dir); // also what came with a login from another PC, whose home names nobody
  return { ...(who ? { who } : {}), at: loginIn(account.provider, dir, file)?.at ?? 0 };
}

export interface TwinMerge {
  keep: Account;
  /** The home the kept row runs on now (undefined: the CLI's default home); equal to keep.home when nothing moves. */
  home: string | undefined;
  drop: Account[];
}

const rank = (a: Account, b: Account) => Number(Boolean(a.thisPcOnly)) - Number(Boolean(b.thisPcOnly)) || a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The merges `accounts` need (none for most PCs); `held` reads what a row's home holds. */
export function twinMerges(accounts: readonly Account[], held: (account: Account) => HomeLogin): TwinMerge[] {
  const groups = new Map<string, Account[]>();
  for (const account of accounts) {
    const email = account.email?.trim().toLowerCase();
    if (account.auth !== 'cli' || !email || !ownHomes(account.provider)) continue;
    const key = `${account.provider}\n${email}`;
    groups.set(key, [...(groups.get(key) ?? []), account]);
  }
  const out: TwinMerge[] = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const logins = new Map(group.map((account) => [account.id, held(account)]));
    const whose = new Set(group.map((account) => logins.get(account.id)!.who).filter(Boolean));
    if (whose.size > 1) continue; // the homes name different logins: two plans of one e-mail
    const [keep, ...drop] = [...group].sort(rank);
    const newest = [...group].sort((a, b) => logins.get(b.id)!.at - logins.get(a.id)!.at)[0];
    const home = logins.get(newest.id)!.at > logins.get(keep.id)!.at ? newest.home : keep.home;
    out.push({ keep, home, drop });
  }
  return out;
}

export interface TwinDeps {
  list(): Account[];
  held(account: Account): HomeLogin;
  /** The twin's row goes on this PC only; `keep`: the row that stays. */
  forget(twin: Account, keep: string): void;
  move(id: string, home: string | undefined): void;
  log?: Logger;
}

/** One login, one plan: a twin row goes on this PC only, the kept one runs on the home with the newest login. */
export class Twins {
  private merging = false; // a merge saves rows, and each saved row asks for one
  private readonly deps: TwinDeps;
  constructor(deps: TwinDeps) { this.deps = deps; }

  merge(): void {
    if (this.merging) return;
    this.merging = true;
    try {
      for (const { keep, home, drop } of twinMerges(this.deps.list(), (account) => this.deps.held(account))) {
        for (const twin of drop) this.deps.forget(twin, keep.id);
        if (home !== keep.home) this.deps.move(keep.id, home);
      }
    } catch (error) { this.deps.log?.warn('plan twins not merged', { error: String(error) }); }
    finally { this.merging = false; }
  }
}
