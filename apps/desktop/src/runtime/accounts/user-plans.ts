// 28.12.2026 (CEO 1.1.4 #68: "I then have no plans, and I have to connect every plan again"): a new company starts with the
// plans of its user. While its first run is open, the plan logins that user already runs in another company on this PC become
// plans here by themselves (adoption.ts bring): the same home, so one sign-in for all of them and no copy of a token. A company
// that is set up keeps what 17.11.2026 decided: a login found later is offered and waits for "Use".
// What comes is a plan another company of the same person has switched on, as "Only me". What does not:
// - a plan somebody else brought into that company or keeps to themselves, or one that company marked "CEOs";
// - an API key: it is a company's own and costs money by use;
// - a plan removed or declined here ("Not here"): the offers carry that (adoption.ts), this file does not see it.
// One doubtful row about a login is enough to leave it an offer. So is a company that cannot be read now: the next look tries again.
// Owns: whether this company still starts, and which homes may come. Never: writes, signs in, or reads a login.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { companyOwnership } from '../../host/company-ownership.ts';
import { REMOVED_FILE } from '../../shared/model/companies.ts';
import type { ProviderId } from '../../shared/model/providers.ts';
import type { Db } from '../db/database.ts';
import { ORIGIN } from '../devices/sync/employee.ts';
import { DB_FILE } from '../portability/backup.ts';
import { bound, used, type App } from '../root/person.ts';
import { KvRepo } from '../store/kv.ts';
import { defaultKey, homeKey, otherCompanies } from './company-homes.ts';
import { wordOf } from './only-me.ts';
import type { AccountServiceDeps } from './service-shape.ts';

type Here = Pick<AccountServiceDeps, 'app' | 'settings' | 'demo'> & { db: Db };

/** The user whose plans come into this company by themselves now; none once it is set up, or where it joins one. */
export function companyStarts({ app, settings, demo, db }: Here): string | undefined {
  if (demo || !app?.companies || !settings) return undefined;
  // 'tour' is the choice of the user: until then nobody knows whose plans these would be. "Set up team again" opens the cards of a company that has the mark.
  const { step, completed } = settings.get().onboarding;
  const kv = new KvRepo(db);
  if (completed || (step !== 'ai' && step !== 'about') || kv.has('company.state', 'setUp') || kv.has('company', 'key') || kv.has('company', 'joining')) return undefined;
  const me = bound(app);
  return !me || me.failed || me.start === 'join' ? undefined : me.id;
}

/** The homes (homeKey, defaultKey) of the plans they run in their other companies here. Those on their other devices: adoption.ts bringOwn. */
export function plansToBring(here: Here): ReadonlySet<string> {
  const me = companyStarts(here);
  return me ? usersPlans(here.app!, me) : new Set<string>();
}

function usersPlans(app: App, me: string): Set<string> {
  const mine = new Set<string>();
  const doubt = new Set<string>();
  using leases = new DisposableStack();
  for (const folder of otherCompanies(app)) {
    leases.use(companyOwnership(folder, 'shared'));
    if (existsSync(path.join(folder, REMOVED_FILE)) || !used(folder) || bound({ ...app, dataDir: folder })?.id !== me) continue;
    readPlans(folder, mine, doubt);
  }
  for (const key of doubt) mine.delete(key);
  return mine;
}

/** One company's word about each plan it runs: its person's own (`mine`, when switched on) or not surely (`doubt`). */
function readPlans(folder: string, mine: Set<string>, doubt: Set<string>): void {
  const file = path.join(folder, DB_FILE);
  if (!existsSync(file)) return; // made, never started
  using db = new DatabaseSync(file, { readOnly: true });
  const self = db.prepare('SELECT ref FROM users WHERE n = (SELECT user_n FROM devices WHERE self = 1)').get()?.ref;
  const alone = !db.prepare('SELECT 1 FROM devices WHERE self = 0 AND COALESCE(user_n <> (SELECT user_n FROM devices WHERE self = 1), 1) LIMIT 1').get();
  const from = db.prepare('SELECT 1 FROM kv WHERE ns = ? AND key = ?');
  for (const row of db.prepare("SELECT * FROM accounts WHERE auth = 'cli'").all()) { // *: a company not started since an update may lack the newest column
    const key = row.home === null ? defaultKey(row.provider as ProviderId) : homeKey(String(row.home));
    const word = wordOf(row.only_for);
    const own = !row.this_pc_only || (word ? word.ref !== undefined && word.ref === self : alone); // nobody chose yet: with one user it can only be theirs
    if (!own || from.get(ORIGIN, `accounts/${String(row.id)}`)) doubt.add(key);
    else if (row.enabled) mine.add(key);
  }
}
