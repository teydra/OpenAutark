// What this company's person may do with a plan home on this PC, by its record of who ever ran it (root/home-owners.ts).
// Unknown – no record of the home, or none that can be read – is never offered, purged or unlinked; a company's own rows
// keep working whatever this says. Every path that offers a sign-in, gives an account its home or puts a sign-in into one
// asks here: ownsDefault and claimDefault for a CLI's default home, knownHomes, claimHome and sharedWithOthers for the rest.
// Owns: those answers and the record of each new home. Never: creates, moves or deletes a home.

import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Account, ProviderId } from '../../shared/model/providers.ts';
import { companyFolder, listCompanies, loginsFolder } from '../root/companies.ts';
import { addRun, addUser, homesIn, lostIn, withdrawUse, type HomeRecord } from '../root/home-owners.ts';
import { bound, owners, recorded, used, type App } from '../root/person.ts';
import { defaultKey, homeKey, homesOf, otherCompanies, usedByAnotherCompany } from './company-homes.ts';

const onlyHers = (kept: HomeRecord | undefined, me: string): boolean => kept?.users.size === 1 && kept.users.has(me);

/** The recorded homes (homeKey) this person may be offered – nobody else ever ran them and no PC took them back – and the
 * rest. Having run one is no permission: another person may have signed in there since. `whole`: nothing was lost before,
 * so a home it does not name was never anybody else's. */
export function knownHomes(app: App): { mine: Set<string>; others: Set<string>; whole: boolean } {
  const known = { mine: new Set<string>(), others: new Set<string>(), whole: false };
  try {
    const me = bound(app)?.id;
    const { homes, lost } = recorded(app, (db) => ({ homes: homesIn(db), lost: lostIn(db) }));
    for (const [home, kept] of homes) known[me && onlyHers(kept, me) && kept.users.get(me) ? 'mine' : 'others'].add(home);
    known.whole = !lost;
  } catch { /* unknown */ }
  return known;
}

/**
 * Whether the sign-in in a CLI's default home is this person's. It is the PC's, so nothing in it says whose: the record
 * must name them alone for it – or nobody, while no other person is known here.
 */
export function ownsDefault(app: App | undefined, provider: ProviderId): boolean {
  if (!app?.companies) return true;
  try {
    const me = bound(app)!.id;
    const { homes, lost } = recorded(app, (db) => ({ homes: homesIn(db), lost: lostIn(db) }));
    const kept = homes.get(defaultKey(provider));
    if (kept) return onlyHers(kept, me);
    return !lost && [...homes.values()].every(({ users }) => [...users.keys()].every((id) => id === me)) && listCompanies(app).every(({ id }) => {
      const dataDir = companyFolder(app, id)!;
      const other = used(dataDir) ? bound({ ...app, dataDir }) : undefined;
      return !other || (other.id === me && !other.failed);
    });
  } catch { return false; }
}

/** Whether that sign-in may be offered to this person's companies and other PCs: theirs, and no login of somebody else came into it since (markDefault). */
export function offersDefault(app: App | undefined, provider: ProviderId): boolean {
  if (!ownsDefault(app, provider)) return false;
  if (!app?.companies) return true;
  try { return recorded(app, homesIn).get(defaultKey(provider))?.users.get(bound(app)!.id) !== false; } catch { return false; }
}

/** A login was put into a CLI's default home, by a sign-in or from a linked PC. `own`: the person's; any other takes the offer back until they sign in there. */
export function markDefault(app: App | undefined, provider: ProviderId, own: boolean): void {
  const me = app?.companies && bound(app)?.id;
  if (!app || !me) return;
  const key = defaultKey(provider);
  owners(app, (db) => {
    if (own) { if (onlyHers(homesIn(db).get(key), me)) addUser(db, key, me, { again: true }); return; }
    addRun(db, key, me);
    withdrawUse(db, key, me);
  });
}

/** Whether no other person's company here runs a CLI's default home by its own rows, which the record may lack when a
 * company could not be read at first and has not started since. Throws when one cannot be read. */
function unusedByOthers(app: App, provider: ProviderId, me: string): boolean {
  using leases = new DisposableStack();
  return otherCompanies(app).filter(used).every((dataDir) =>
    !homesOf(dataDir, leases).has(defaultKey(provider)) || bound({ ...app, dataDir })?.id === me);
}

/**
 * A new account here would run in a CLI's default home: true when that is this person's (ownsDefault) – and recorded as
 * theirs by then. `signedOut`: that CLI says nobody is signed in there, so it is free unless the record or another
 * company's accounts name another, or a company here cannot be read.
 */
export function claimDefault(app: App | undefined, provider: ProviderId, signedOut = false): boolean {
  if (!app?.companies) return true;
  try {
    const me = bound(app)!.id;
    const free = signedOut ? unusedByOthers(app, provider, me) : ownsDefault(app, provider);
    return owners(app, (db) => {
      const kept = homesIn(db).get(defaultKey(provider));
      const mine = kept ? onlyHers(kept, me) : free;
      if (mine) addUser(db, defaultKey(provider), me, { again: signedOut }); // free again; else what markDefault said stays
      return mine;
    });
  } catch { return false; }
}

/** The record of `home` when surely nobody but this person ever ran it. */
export function exclusiveHome(app: App, home: string): HomeRecord | undefined {
  try {
    const me = bound(app)?.id;
    const kept = recorded(app, homesIn).get(homeKey(home));
    return me && kept?.sure && onlyHers(kept, me) ? kept : undefined;
  } catch { return undefined; }
}

/** Whether a linked PC's plan made this home here, as far as the record knows. */
export const syncedHere = (app: App, home: string): boolean => recorded(app, homesIn).get(homeKey(home))?.synced !== false;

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

/** Whether signing in or out in this account's home could reach another person: one who ran it too, or one the record cannot rule out. */
export function sharedWithOthers(app: App | undefined, { provider, home }: Pick<Account, 'provider' | 'home'>): boolean {
  if (!app?.companies) return false;
  const me = bound(app)?.id;
  if (!me) return false;
  if (!home) return !ownsDefault(app, provider);
  try {
    return !onlyHers(recorded(app, homesIn).get(homeKey(home)), me);
  } catch { return !homeKey(home).startsWith(homeKey(ownFolder(app, me)) + path.sep); }
}

/** A sign-in offered here, in `home` or in the CLI's default one, is this person's plan now. */
export function recordHome(app: App | undefined, { provider, home }: Pick<Account, 'provider' | 'home'>): void {
  const me = app?.companies && bound(app)?.id;
  if (app && me) owners(app, (db) => addUser(db, home ? homeKey(home) : defaultKey(provider), me));
}

/** A linked PC took the account in this home back; its files may still be here. */
export function withdrawHome(app: App | undefined, home: string): void {
  const me = app?.companies && bound(app)?.id;
  if (app && me) owners(app, (db) => withdrawUse(db, homeKey(home), me));
}
