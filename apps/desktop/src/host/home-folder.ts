// A mark alone never hides a company. Recheck the binding and both durable ways it can have become a company:
// settings and the database (including a join committed before finishFirstRun). Only marked folders need a database
// read when listing, as for loadingOf. A missing database is normal between making the binding and the first boot.
// Owns: what main and every runtime can tell from a folder. Never: reads a key's value or changes a company.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { folderBinding, homeUser, personId, registrationId } from '../shared/home-user.ts';
import { stripJsonc } from '../shared/jsonc.ts';
import { LOCAL_PROFILE_FILE, REMOVED_FILE } from '../shared/model/companies.ts';
import { userHomes } from '../shared/model/my-id.ts';
import { CREATING_FILE } from './company-folder.ts';
import { FOLLOW_FILE } from './company-loading.ts';
import { companyOwnership, privateFile } from './company-ownership.ts';
import { again, markIn, noMark, readHome, USER_HOME_FILE, type UserHome } from './user-home.ts';

function directory(dir: string): boolean {
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) throw new Error('Unreadable local folder.');
  return !!stat;
}

function contents(dir: string, name: string): string | undefined {
  const file = path.join(dir, name);
  return privateFile(file) ? readFileSync(file, 'utf8') : undefined;
}

export function bindingIn(dir: string) {
  if (!directory(dir)) throw new Error('Missing local folder.');
  return folderBinding(contents(dir, LOCAL_PROFILE_FILE));
}

/** Selection only, never listing or cleanup. Between publishing a numbered home's mark and its binding
 * there may be just the two atomic writers' scratch files, logs or a creation mark. Any other entry
 * (including an old database, settings or a pending load) preserves the normal company path. */
export function pendingHome(dir: string): boolean {
  if (!userHomes.on) return false;
  try {
    const names = readdirSync(dir);
    const scratch = (name: string, file: string) => name.startsWith(file + '.') && /^\d+\.tmp$/.test(name.slice(file.length + 1));
    const mark = (name: string) => name === USER_HOME_FILE || scratch(name, USER_HOME_FILE);
    return names.some(mark) && names.every((name) => mark(name) || name === 'logs' || name === CREATING_FILE
      || scratch(name, LOCAL_PROFILE_FILE));
  } catch { return false; }
}

/** The first folder loses its binding in the bin. Its removal mark stays; keep just the person, never a join code. */
export function removedUser(dir: string): { user?: string } {
  if (userHomes.on) {
    try {
      const user = bindingIn(dir)?.user;
      if (user) return { user };
    } catch { /* do not guess an owner */ }
  }
  return {};
}

/** Undefined: not safe to redirect. Empty string: the one user from before there were registrations. */
export function userOfFolder(root: string, dir: string): string | undefined {
  try {
    let user = bindingIn(dir)?.user;
    if (!user) {
      const removed = contents(dir, REMOVED_FILE);
      if (removed) {
        const saved = JSON.parse(removed).user;
        if (saved !== undefined && !personId(saved)) return;
        user = saved;
      }
    }
    const profiles = path.join(root, '.profiles');
    const registry = path.join(profiles, 'local');
    return homeUser(user, (id) => directory(profiles) && directory(registry) && (id
      ? directory(path.join(registry, id))
      : readdirSync(registry).some((name) => registrationId.test(name))));
  } catch { return undefined; }
}

/** Throws on doubt. */
export function unfinishedUser(dir: string): string | undefined {
  const binding = bindingIn(dir);
  if (!binding || binding.reserved || lstatSync(path.join(dir, FOLLOW_FILE), { throwIfNoEntry: false })
    || lstatSync(path.join(dir, REMOVED_FILE), { throwIfNoEntry: false }) || becameCompany(dir)) return;
  return binding.user;
}

/** Throws on doubt. A committed join is a company even when the app stopped before setting the step to done. */
function becameCompany(dir: string): boolean {
  const settings = contents(dir, 'settings.json');
  if (settings !== undefined) {
    const saved = JSON.parse(stripJsonc(settings));
    if (!saved || typeof saved !== 'object' || Array.isArray(saved) || saved.onboarding?.step === 'done') return true;
  }
  return companyInside(dir);
}

/** What the runtime itself wrote: "set up", or a join. */
function companyInside(dir: string): boolean {
  const file = path.join(dir, 'workforce.db');
  if (!privateFile(file)) return false;
  using lease = companyOwnership(dir, 'shared'); void lease;
  using db = new DatabaseSync(file, { readOnly: true, timeout: 100 });
  return Boolean(db.prepare(`SELECT 1 FROM kv WHERE (ns = 'company' AND key IN ('key', 'joining'))
    OR (ns = 'company.state' AND key = 'setUp')`).get());
}

/** A folder named for a company, a join or a code, and none in it yet. The binding keeps those words for good, so what was
 * set up there decides. Throws on doubt. */
export function onlyMeant(dir: string): boolean {
  return Boolean(bindingIn(dir)?.reserved) && !becameCompany(dir);
}

/** For main, which waits in a home: a folder it cannot read has not become a company. The settings it knows from the runtime. */
export function holdsCompany(dir: string): boolean {
  try { return companyInside(dir); } catch { return false; }
}

/** What a folder is once its runtime is up, which marks a new home before that. Undefined: it cannot be told now. */
export function folderKind(dir: string): 'home' | 'company' | undefined {
  try {
    if (noMark(dir)) return 'company';
    const user = unfinishedUser(dir);
    const home = readHome(dir);
    if (user && !home) return;
    return user && home?.user === user ? 'home' : 'company'; // an old mark, or somebody else's, holds nothing back
  } catch { return undefined; }
}

/** Read the mark last as well: leaveHome takes it away before a join or set-up can commit. */
export function homeIn(dir: string): UserHome | undefined {
  try { return homeNow(dir); } catch { /* a folder we cannot check is listed */ }
}

/** The same for the runtime in that folder, which must not begin a company on a doubt: it throws when it cannot be told now. */
export function homeNow(dir: string): UserHome | undefined {
  if (!userHomes.on || !markIn(dir)) return;
  const user = again(() => unfinishedUser(dir));
  const home = markIn(dir);
  if (user && home?.user === user) return home;
}
