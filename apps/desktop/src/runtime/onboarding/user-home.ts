// Before the first company: only a desktop makes a user home, and a runtime without a window leaves the one it runs in as it
// is. Its binding, not a lingering mark, decides whose.
// Owns: the mark's lifetime. Never: declares a company set up, changes its binding or deletes a folder.
import { homeIn, pendingHome, unfinishedUser, userOfFolder } from '../../host/home-folder.ts';
import { readHome, removeHome, writeHome, type UserHome } from '../../host/user-home.ts';
import { userHomes } from '../../shared/model/my-id.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { allFolders, companyFolder } from '../root/companies.ts';
import { KvRepo } from '../store/kv.ts';
import { companyBegins, companyWaits, prepareCompany } from './home-steps.ts';

// The synchronous grant commit and markSetUp both have the database. Only a start in a home, or one that can make it, registers here.
type Publish = (home: boolean, changing: boolean) => void;
interface Desktop { dir: string; settings: Pick<RuntimeServices['settings'], 'get'>; publish?: Publish; leaving?: boolean; off?: () => void }
const desktops = new WeakMap<Db, Desktop>();

/** This process's folder is a user's home at this moment. */
export function inHome(db: Db): boolean {
  const desktop = desktops.get(db);
  return !!(desktop && homeIn(desktop.dir));
}

/** Runtime discovery is optional at startup. Only a desktop home can need another publication in this process. */
export function publishHome(db: Db, publish: Publish): void {
  const desktop = desktops.get(db);
  const home = inHome(db);
  if (desktop && home) desktop.publish = publish;
  try { publish(home, false); } catch { /* the CLI can still ask for an explicit folder */ }
}

export function startHome(s: Pick<RuntimeServices, 'host' | 'db' | 'settings' | 'bus'>): void {
  if (!userHomes.on || s.host.noScreen) return;
  const { app } = s.host;
  if (!app.companies && !(app.dataDir && homeIn(app.dataDir))) return; // started without the app (cli.ts): it makes no home
  const desktop: Desktop = { dir: app.dataDir, settings: s.settings };
  desktops.set(s.db, desktop);
  if (app.companies) markHome(s, app.companies.dir);
  if (homeIn(desktop.dir)) desktop.off = s.bus.on('settings.updated', () => followStep(s.db, desktop));
}

function markHome(s: Pick<RuntimeServices, 'host' | 'db' | 'settings'>, root: string): void {
  const { app } = s.host;
  const dir = app.dataDir;
  try {
    const kv = new KvRepo(s.db);
    if (kv.has('company.state', 'setUp') || kv.has('company', 'key') || kv.has('company', 'joining')
      || s.settings.get().onboarding?.step === 'done') {
      removeHome(dir);
      return;
    }
    if (app.start) return;
    const user = unfinishedUser(dir);
    if (!user || readHome(dir)?.user === user) return; // keep begin, even after another company arrived
    const own = userOfFolder(root, dir);
    if (own === undefined) return;
    for (const entry of allFolders(app)) {
      if (entry.current || entry.home) continue;
      const sibling = companyFolder(app, entry.id)!;
      if (entry.id !== null && pendingHome(sibling)) continue;
      const other = userOfFolder(root, sibling);
      if (other === undefined || other === own) return;
    }
    if (unfinishedUser(dir) === user) writeHome(dir, { user });
  } catch { /* a folder this start cannot verify and mark remains listed */ }
}

/** The step also changes in the settings file and from another device, where nobody calls leaveHome. */
function followStep(db: Db, desktop: Desktop): void {
  if (desktop.leaving) return; // leaveHome looks at what stands once its commit is through
  const step = desktop.settings.get().onboarding?.step;
  if (step === 'done') leaveHome(db, () => {});
  else if (step && step !== 'tour') prepareCompany(db); // "New company" is open: its AI card shows what this PC has
}

/**
 * What stands decides, not whether the commit threw: a save that failed can have found "done" in the file, and a transaction
 * around it can still be taken back after it went well. So this looks once every transaction is over, kept or not. Once "set
 * up" stands, what waited for a company begins; the commit of a join alone is not that yet. When the folder is still that
 * user's and no company, it is his home again.
 */
function settle(db: Db, desktop: Desktop, home: UserHome | undefined, publish: Publish | undefined): void {
  const { dir } = desktop;
  db.afterCommit(() => {
    try {
      if (desktop.settings.get().onboarding?.step === 'done' || new KvRepo(db).has('company.state', 'setUp')) {
        desktop.off?.();
        delete desktop.off;
        companyBegins(db); // safe to call twice
      } else if (home && unfinishedUser(dir) === home.user) {
        if (!readHome(dir)) writeHome(dir, home);
        if (publish && homeIn(dir)?.user === home.user) {
          desktop.publish = publish;
          publish(true, true);
        }
      }
    } catch { /* listed until the next start; the caller's own error counts */ }
  }, () => settle(db, desktop, home, publish));
}

/**
 * Everything from removal to commit must be synchronous. Never restore over a committed company or a new binding. Whether a
 * home is left is decided once, before anything changes, and the commit is told: a file that cannot be read just now does not
 * make it a company, for this process itself knows that it still waits for one.
 */
export function leaveHome<T>(db: Db, commit: (home: boolean) => T): T {
  const desktop = userHomes.on && desktops.get(db);
  if (!desktop) return commit(false);
  const { dir, publish, leaving } = desktop;
  const home = homeIn(dir);
  const left = home !== undefined || companyWaits(db);
  desktop.leaving = true;
  try {
    // A previous mark can reappear. Withdraw the independent CLI signal before a durable change, too.
    publish?.(false, true);
    removeHome(dir);
    delete desktop.publish;
    return commit(left);
  } finally {
    desktop.leaving = leaving;
    settle(db, desktop, home, publish);
  }
}
