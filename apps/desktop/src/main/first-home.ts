// A first folder in the bin may no longer name anyone. A plain start then needs a home of its own, not a
// guess at another user's company. Keep the choice beside the companies, never in the folder being swept.
// Owns: the fallback of launchCompany, including its first binding. Never: changes the removal mark or an old folder.
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { companyOwnership, privateFile, startupOwnership } from '../host/company-ownership.ts';
import { bindingIn, userOfFolder } from '../host/home-folder.ts';
import { writeHome } from '../host/user-home.ts';
import { registrationId } from '../shared/home-user.ts';
import { LOCAL_PROFILE_FILE, nextCompanyId, REMOVED_FILE } from '../shared/model/companies.ts';

// As for a started folder (root/person.ts): not just its name, which can be used again.
function stamp(file: string): string {
  const stat = lstatSync(file, { bigint: true });
  return `${stat.dev}:${stat.ino}:${stat.birthtimeNs}${stat.isFile() ? ':' + stat.mtimeNs : ''}`;
}

/** Only the very folder we made, for this removal, still bound to that person. Setup takes the home mark away. */
function previous(root: string, file: string, removal: string): string | undefined {
  if (!privateFile(file)) return;
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    const { id, user } = saved;
    if (saved.removal !== removal || typeof id !== 'string' || !/^company-[1-9][0-9]*$/.test(id)
      || typeof user !== 'string' || !registrationId.test(user)) return;
    const dir = path.join(root, id);
    if (stamp(dir) !== saved.folder || lstatSync(path.join(dir, REMOVED_FILE), { throwIfNoEntry: false })) return;
    const binding = bindingIn(dir);
    if (binding && !binding.reserved && binding.user === user && binding.storeId === user && userOfFolder(root, dir) === '') return id;
  } catch { /* an incomplete record, a folder gone or a binding no longer known */ }
}

/** Called only when no company or home of the first folder's user can open. Make a fresh binding, just as
 * startPerson would, before the next plain start can arrive. Never give the removed company this new identity. */
export function firstHome({ first, dir }: { first: string; dir: string }): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Two starts before Electron takes its per-company lock must not publish different destinations.
  using choice = companyOwnership(dir, 'exclusive'); void choice;
  const file = path.join(dir, '.first-home.json');
  const removal = stamp(path.join(first, REMOVED_FILE));
  const found = previous(dir, file, removal);
  if (found) return found;

  const id = nextCompanyId(readdirSync(dir));
  const folder = path.join(dir, id);
  using startup = startupOwnership(folder); void startup;
  mkdirSync(folder, { mode: 0o700 });
  const user = randomUUID();
  writeHome(folder, { user });
  const temp = `${file}.${randomUUID()}.tmp`;
  const options = { flag: 'wx', mode: 0o600, flush: true };
  writeFileSync(temp, JSON.stringify({ removal, id, folder: stamp(folder), user }), options);
  renameSync(temp, file);
  writeFileSync(path.join(folder, LOCAL_PROFILE_FILE), JSON.stringify({ id: user, storeId: user }), options);
  return id;
}
