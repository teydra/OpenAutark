// What this company's person may do with a plan home on this PC, by its record of who ever ran it (root/home-owners.ts).
// Unknown – no record of the home, or none that can be read – is never offered, purged or unlinked; a company's own rows
// keep working whatever this says.
// Owns: those answers and the record of each new home. Never: creates, moves or deletes a home.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { loginsFolder } from '../root/companies.ts';
import { addUser, homesIn, type HomeRecord } from '../root/home-owners.ts';
import { bound, owners, type App } from '../root/person.ts';
import { homeKey, usedByAnotherCompany } from './company-homes.ts';

/** The homes (homeKey) this person has run on this PC, and those only others have. */
export function knownHomes(app: App): { mine: Set<string>; others: Set<string> } {
  const known = { mine: new Set<string>(), others: new Set<string>() };
  try {
    const me = bound(app)?.id;
    for (const [home, { users }] of owners(app, homesIn)) known[me && users.has(me) ? 'mine' : 'others'].add(home);
  } catch { /* unknown */ }
  return known;
}

/** The record of `home` when surely nobody but this person ever ran it. */
export function exclusiveHome(app: App, home: string): HomeRecord | undefined {
  try {
    const me = bound(app)?.id;
    const kept = owners(app, homesIn).get(homeKey(home));
    return me && kept?.sure && kept.users.size === 1 && kept.users.has(me) ? kept : undefined;
  } catch { return undefined; }
}

/** Whether another person ever ran `home`, may run it now, or that cannot be told. */
export function usedByAnotherPerson(app: App, home: string): boolean {
  if (!app.companies) return false;
  if (!exclusiveHome(app, home)) return true;
  const me = bound(app)!.id;
  using leases = new DisposableStack();
  return usedByAnotherCompany(app, home, leases, (folder) => {
    const other = bound({ ...app, dataDir: folder });
    return other?.id === me && other.state !== 'open';
  });
}

/**
 * The home of a new account `id` here, recorded as this person's before anyone can find it. The account's own folder in
 * the plan store – unless it is there already as somebody else's or nobody's known: then one in this person's own folder.
 */
export function claimHome(app: App | undefined, accounts: string, provider: string, id: string, synced = false): string {
  const own = path.join(accounts, provider, id);
  const me = app?.companies && bound(app)?.id;
  if (!app || !me) return own;
  const apart = path.join(loginsFolder(app)!, '.profiles', me, provider, id);
  try {
    return owners(app, (db) => {
      const homes = homesIn(db);
      const kept = homes.get(homeKey(own));
      const home = (kept ? kept.users.has(me) : !existsSync(own)) ? own : apart;
      addUser(db, homeKey(home), me, { sure: !existsSync(home), synced });
      return home;
    });
  } catch { return existsSync(own) ? apart : own; }
}
