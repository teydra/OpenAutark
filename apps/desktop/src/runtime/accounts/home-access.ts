// What this company's person may do with a plan home on this PC, by its record of who ever ran it (root/home-owners.ts).
// Unknown – no record of the home, or none that can be read – is never offered, purged or unlinked; a company's own rows
// keep working whatever this says.
// Owns: those answers and the record of each new home. Never: creates, moves or deletes a home.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { loginsFolder } from '../root/companies.ts';
import { addUser, homesIn, withdrawCopy, type HomeRecord } from '../root/home-owners.ts';
import { bound, owners, recorded, type App } from '../root/person.ts';
import { homeKey, usedByAnotherCompany } from './company-homes.ts';

const onlyHers = (kept: HomeRecord | undefined, me: string): boolean => kept?.users.size === 1 && kept.users.has(me);

/** The recorded homes (homeKey) this person may be offered – nobody else ever ran them and no PC took them back – and the
 * rest. Having run one is no permission: another person may have signed in there since. */
export function knownHomes(app: App): { mine: Set<string>; others: Set<string> } {
  const known = { mine: new Set<string>(), others: new Set<string>() };
  try {
    const me = bound(app)?.id;
    for (const [home, kept] of recorded(app, homesIn)) known[me && onlyHers(kept, me) && kept.users.get(me) ? 'mine' : 'others'].add(home);
  } catch { /* unknown */ }
  return known;
}

/** The record of `home` when surely nobody but this person ever ran it. */
export function exclusiveHome(app: App, home: string): HomeRecord | undefined {
  try {
    const me = bound(app)?.id;
    const kept = recorded(app, homesIn).get(homeKey(home));
    return me && kept?.sure && onlyHers(kept, me) ? kept : undefined;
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
    return other?.id === me && !other.failed;
  });
}

/** This person's own folder in the plan stores: nobody else gets a home in it. */
const ownFolder = (app: App, me: string) => path.join(loginsFolder(app)!, '.profiles', me);

/**
 * The home of a new account `id` here, recorded as this person's before anyone can find it. The account's own folder in
 * the plan store – unless it is there already as anybody else's or nobody's known: then a free one in this person's folder.
 */
export function claimHome(app: App | undefined, accounts: string, provider: string, id: string, synced = false): string {
  const own = path.join(accounts, provider, id);
  const me = app?.companies && bound(app)?.id;
  if (!app || !me) return own;
  const pick = (free: (home: string) => boolean): string => {
    const apart = path.join(ownFolder(app, me), provider, id);
    let home = own;
    for (let n = 1; !free(home); n++) home = n === 1 ? apart : `${apart}-${n}`;
    return home;
  };
  try {
    return owners(app, (db) => {
      const homes = homesIn(db);
      const home = pick((at) => { const kept = homes.get(homeKey(at)); return kept ? onlyHers(kept, me) : !existsSync(at); });
      addUser(db, homeKey(home), me, { sure: !existsSync(home), synced, again: true });
      return home;
    });
  } catch { return pick((at) => !existsSync(at)); }
}

/** Whether a new sign-in in `home` could reach another person: one who ran it too, or one the record cannot rule out. */
export function sharedWithOthers(app: App | undefined, home: string): boolean {
  if (!app?.companies) return false;
  const me = bound(app)?.id;
  if (!me) return false;
  try {
    return !onlyHers(recorded(app, homesIn).get(homeKey(home)), me);
  } catch { return !homeKey(home).startsWith(homeKey(ownFolder(app, me)) + path.sep); }
}

/** A sign-in offered here is this person's plan now. */
export function recordHome(app: App | undefined, home: string): void {
  const me = app?.companies && bound(app)?.id;
  if (app && me) owners(app, (db) => addUser(db, homeKey(home), me));
}

/** The PC this copy came from took it back; its files may still be here. */
export function withdrawHome(app: App | undefined, home: string): void {
  const me = app?.companies && bound(app)?.id;
  if (app && me) owners(app, (db) => withdrawCopy(db, homeKey(home), me));
}
