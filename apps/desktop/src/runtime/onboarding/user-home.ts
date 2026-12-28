// Before the first company: only a desktop can have a user home. Its binding, not a lingering mark, decides whose.
// Owns: the mark's lifetime. Never: declares a company set up, changes its binding or deletes a folder.
import { homeIn, pendingHome, unfinishedUser, userOfFolder } from '../../host/home-folder.ts';
import { readHome, removeHome, writeHome } from '../../host/user-home.ts';
import { userHomes } from '../../shared/model/my-id.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { allFolders, companyFolder } from '../root/companies.ts';
import { KvRepo } from '../store/kv.ts';

// The synchronous grant commit and markSetUp both have the database. Only a desktop start registers one here.
type Publish = (home: boolean, changing: boolean) => void;
const desktops = new WeakMap<Db, { dir: string; publish?: Publish }>();

/** Runtime discovery is optional at startup. Only a desktop home can need another publication in this process. */
export function publishHome(db: Db, publish: Publish): void {
  const desktop = desktops.get(db);
  const home = !!(desktop && homeIn(desktop.dir));
  if (desktop && home) desktop.publish = publish;
  try { publish(home, false); } catch { /* the CLI can still ask for an explicit folder */ }
}

export function startHome(s: Pick<RuntimeServices, 'host' | 'db' | 'settings'>): void {
  if (!userHomes.on || s.host.noScreen) return;
  const { app } = s.host;
  if (!app.companies) return;
  const { dir: root } = app.companies;
  const dir = app.dataDir;
  desktops.set(s.db, { dir });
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

/** Everything from removal to commit must be synchronous. Never restore over a committed company or a new binding. */
export function leaveHome<T>(db: Db, commit: () => T): T {
  const desktop = userHomes.on && desktops.get(db);
  if (!desktop) return commit();
  const { dir, publish } = desktop;
  const home = homeIn(dir);
  try {
    // A previous mark can reappear. Withdraw the independent CLI signal before a durable change, too.
    publish?.(false, true);
    removeHome(dir);
    delete desktop.publish;
    return commit();
  } catch (error) {
    try {
      if (home && unfinishedUser(dir) === home.user) {
        if (!readHome(dir)) writeHome(dir, home);
        if (publish && homeIn(dir)?.user === home.user) {
          desktop.publish = publish;
          publish(true, true);
        }
      }
    } catch { /* listed until the next start; preserve the original error */ }
    throw error;
  }
}
