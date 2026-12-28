// Before the first company: only a desktop can have a user home. Its binding, not a lingering mark, decides whose.
// Owns: the mark's lifetime. Never: declares a company set up, changes its binding or deletes a folder.
import { homeIn, pendingHome, unfinishedUser, userOfFolder } from '../../host/home-folder.ts';
import { readHome, removeHome, writeHome } from '../../host/user-home.ts';
import { userHomes } from '../../shared/model/my-id.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { allFolders, companyFolder } from '../root/companies.ts';
import { KvRepo } from '../store/kv.ts';
import { companyBegins, prepareCompany } from './home-steps.ts';

// The synchronous grant commit and markSetUp both have the database. Only a desktop start registers one here.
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
  if (!app.companies) return;
  const desktop: Desktop = { dir: app.dataDir, settings: s.settings };
  desktops.set(s.db, desktop);
  markHome(s, app.companies.dir);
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

/** Once "set up" stands, what waited for a company begins; the commit of a join alone is not that yet. */
function settled(db: Db, desktop: Desktop): void {
  const done = desktop.settings.get().onboarding?.step === 'done';
  if (!done && !new KvRepo(db).has('company.state', 'setUp')) return;
  const begin = () => { // safe to call twice
    desktop.off?.();
    delete desktop.off;
    companyBegins(db);
  };
  db.afterCommit(begin);
  if (done) setImmediate(begin); // the settings file keeps "done" also when the transaction around it is taken back
}

/** Everything from removal to commit must be synchronous. Never restore over a committed company or a new binding. */
export function leaveHome<T>(db: Db, commit: () => T): T {
  const desktop = userHomes.on && desktops.get(db);
  if (!desktop) return commit();
  const { dir, publish, leaving } = desktop;
  const home = homeIn(dir);
  let result: T;
  desktop.leaving = true;
  try {
    // A previous mark can reappear. Withdraw the independent CLI signal before a durable change, too.
    publish?.(false, true);
    removeHome(dir);
    delete desktop.publish;
    result = commit();
  } catch (error) {
    try {
      settled(db, desktop); // a save that fails can have found "done" in the file first
      if (home && unfinishedUser(dir) === home.user) {
        if (!readHome(dir)) writeHome(dir, home);
        if (publish && homeIn(dir)?.user === home.user) {
          desktop.publish = publish;
          publish(true, true);
        }
      }
    } catch { /* listed until the next start; preserve the original error */ }
    throw error;
  } finally { desktop.leaving = leaving; }
  settled(db, desktop);
  return result;
}
