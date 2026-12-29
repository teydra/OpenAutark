// A first folder in the bin may no longer name anyone. A plain start then needs a home of its own, not a
// guess at another user's company. Keep the choice beside the companies, never in the folder being swept.
// 28.12.2026: whoever takes their last company off this PC stays the same person, in a home for their own id. The note beside
// the companies says who that was last, and which removals it has counted already (companies.ts settleRemovals).
// Owns: the fallback of launchCompany, including its first binding; making the home of a known person, and the note of whose
// it is. Never: changes the removal mark or an old folder.
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { companyOwnership, privateFile, startupOwnership } from '../host/company-ownership.ts';
import { bindingIn, userOfFolder } from '../host/home-folder.ts';
import { persistChanges } from '../host/replacement-durability.ts';
import { again, writeHome } from '../host/user-home.ts';
import { personId, registrationId } from '../shared/home-user.ts';
import { LOCAL_PROFILE_FILE, nextCompanyId, REMOVED_FILE } from '../shared/model/companies.ts';

// As for a started folder (root/person.ts): not just its name, which can be used again.
export function stamp(file: string): string {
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

/** A power cut must not undo what the next step builds on. Some drives cannot sync a folder: the step holds all the same.
 * A disk that fails or is full throws, before anything is decided. */
function settle(trees: string[], dirs: string[] = []): void {
  try { persistChanges(trees, dirs); } catch (error) {
    if (['EIO', 'ENOSPC', 'EDQUOT', 'EROFS'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
  }
}

/** Whole or not at all, also after a power cut. */
function writeWhole(file: string, text: string): void {
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, text, { flag: 'wx', mode: 0o600, flush: true });
    renameSync(temp, file);
  } finally { rmSync(temp, { force: true }); }
  settle([], [path.dirname(file)]);
}

/** A new home for this person. Its folder gets its number only once mark and binding are in it, so no list ever finds
 * half of one. The caller holds the lock of all companies. */
export function makeHome(dir: string, { user, storeId }: { user: string; storeId: string }): void {
  const made = mkdtempSync(path.join(dir, '.home-'));
  try {
    writeHome(made, { user });
    writeFileSync(path.join(made, LOCAL_PROFILE_FILE), JSON.stringify({ id: user, storeId }), { flag: 'wx', mode: 0o600, flush: true });
    settle([made]);
    for (let left = 3; ; left -= 1) {
      const id = nextCompanyId(readdirSync(dir));
      using startup = startupOwnership(path.join(dir, id)); void startup;
      try { renameSync(made, path.join(dir, id)); } catch (error) {
        if (left > 1) continue; // "+" just took the number, or a scanner looks into the folder
        throw error;
      }
      settle([], [dir]);
      return;
    }
  } catch (error) {
    rmSync(made, { recursive: true, force: true });
    throw error;
  }
}

/** Beside the companies: who last took their last company off this PC (an id, no name), and the removals counted so far. */
const LAST_PERSON = '.last-person.json';
const COUNTED_MAX = 100;

/** Nobody and nothing: no note, or one that cannot be read. */
export function lastPerson(dir: string): { user?: string; counted: string[] } {
  try {
    const file = path.join(dir, LAST_PERSON);
    const { user, counted } = privateFile(file) ? JSON.parse(again(() => readFileSync(file, 'utf8'))) : {} as Record<string, unknown>;
    return { ...(personId(user) ? { user } : {}), counted: Array.isArray(counted) ? counted.filter((key) => typeof key === 'string') : [] };
  } catch { return { counted: [] }; }
}

/** One removal is looked after. `user`: they have no company left here. In one step, so that no removal counts twice and
 * puts an earlier person first again. */
export function countRemoval(dir: string, key: string, user?: string): void {
  const before = lastPerson(dir);
  writeWhole(path.join(dir, LAST_PERSON), `${JSON.stringify({ user: user ?? before.user, counted: [...before.counted, key].slice(-COUNTED_MAX) })}\n`);
}
