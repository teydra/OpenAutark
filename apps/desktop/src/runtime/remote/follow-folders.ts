// Owns: reserving the same folder on a retry and handing an unused one to setup.
// Never: reuses a different user's folder, or releases an unanswered request for setup.
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { dropMark, FOLLOW_FILE, followMarkAt, loadingOf, mayHavePlace, readMark, unfinishedJoin, type FollowMark } from '../../host/company-loading.ts';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { isCompanyId, REMOVED_FILE } from '../../shared/model/companies.ts';
import { addedUser, sameUser } from '../root/local-users.ts';
import { companyFolder } from '../root/companies.ts';
import { verifiedBindings } from '../root/person.ts';
import { renameRetrying } from '../root/text-doc.ts';
import { storedKey, type KeyRead } from './company-keys.ts';
import { freeLock, heldSince, lockOf, takeLock } from './follow-lock.ts';

type App = Pick<AppInfo, 'dataDir' | 'companies'>;

/** A reservation stays with its user even with the picker off. Unknown is not a match. */
export function ownReservation(app: App, id: string | null): boolean {
  const dataDir = companyFolder(app, id);
  if (!dataDir || !sameUser(app, id)) return false;
  const owner = addedUser(app);
  return owner !== undefined && addedUser({ ...app, dataDir }) === owner;
}

/** A marked add may span this person's different old profile ids. Verify both records, never
 * their names. This does not make the companies siblings for any other purpose. */
export function followProfile(app: App, id: string | null, own?: string, other?: string): boolean {
  if (!own || !other || !ownReservation(app, id)) return false;
  if (own === other) return true;
  try {
    const binding = verifiedBindings(app);
    const dir = companyFolder(app, id);
    return !!dir && binding(app.dataDir)?.id === own && binding(dir)?.id === other &&
      addedUser(app) === null && addedUser({ ...app, dataDir: dir }) === null;
  } catch { return false; }
}

/** A reader must see either the old reservation or the whole next one. Unlike text documents,
 * never truncate a busy destination in place and never recreate a removed folder. */
export function writeFollowMark(dir: string, mark: FollowMark): void {
  const file = path.join(dir, FOLLOW_FILE);
  const temp = file + '.' + randomBytes(12).toString('hex') + '.tmp';
  try {
    writeFileSync(temp, JSON.stringify(mark), { flag: 'wx', mode: 0o600, flush: true });
    renameRetrying(temp, file);
  } catch (error) {
    try { unlinkSync(temp); } catch { /* not a reservation */ }
    throw error;
  }
}

/** For how long this PC has been adding the company `key` now; undefined: it is not. */
export function addingSince(app: App, key: string): number | undefined {
  return app.companies ? heldSince(lockOf(app.companies.dir, key)) : undefined;
}

/** A folder of this company's user made for `key` before and not removed (its follow broke off): it is used again, never a second one. */
export function markedFor(app: App, root: string, key: string, read?: (dir: string) => KeyRead): string | undefined {
  let ids: string[];
  try { ids = readdirSync(root).filter(isCompanyId); } catch { throw unavailable(NOT_ADDED); }
  return ids.find((id) => {
    const dir = path.join(root, id);
    if (existsSync(path.join(dir, REMOVED_FILE))) return false;
    const mark = readMark(dir);
    if (mark === 'held') throw unavailable(NOT_ADDED);
    if (!mark || mark === 'broken' || mark.key !== key || !ownReservation(app, id)) return false; // a broken one hinders no add: it gets a new folder
    const holds = (read ?? storedKey)(dir);
    if (another(holds, mark)) { dropMark(dir); return false; } // also when the old mark cannot go now: it hinders no add
    if (holds === undefined) return true;
    const old = unfinishedJoin(dir);
    if (!old || old.onboard) throw unavailable(NOT_ADDED);
    return true;
  });
}

/** The folder holds another company than its mark names, and none came for that mark: a leftover. */
const another = (holds: KeyRead, mark: FollowMark): boolean => !!holds && !mark.holder && holds !== mark.key;

/** A key can now mean filling. Never remove or reuse its folder, nor take its mark off just because the grant came. */
export function stillEmpty(dir: string, read: (dir: string) => KeyRead = storedKey): boolean {
  const key = read(dir);
  const mark = followMarkAt(dir);
  if (mark && another(key, mark)) dropMark(dir);
  return key === undefined;
}

const BEING_ADDED = 'A company from your other device is being added here right now. This can take a few minutes.';
const WAS_REMOVED = 'This company was removed from this PC. Close this window and open Autark again.';
/** With its mark left the folder would still count as one being added, and could be removed as such. */
const MARK_STAYS = 'Another program is using this company\'s folder right now. Please try again in a moment.';

/** This folder is made for a company that is being added to it right now (remote.state `adding`). */
export function addingHere(app: App): boolean {
  const mark = followMarkAt(app.dataDir);
  return mark !== undefined && loadingOf(app.dataDir) === 'asking' && addingSince(app, mark.key) !== undefined;
}

/**
 * The person is about to set this company up, or to join one in it, by hand: why that cannot be now – the add this folder
 * was made for still runs, or the folder was removed while it started (tidyFollows: it goes to the bin once it ends) –, else
 * undefined. Only a folder known not to have asked can be taken over: another PC may already know this device.
 */
export function useByHand(app: App): string | undefined {
  const refusal = () => (existsSync(path.join(app.dataDir, REMOVED_FILE)) ? WAS_REMOVED : undefined);
  const mark = readMark(app.dataDir);
  if (mark === 'held') return refusal() ?? MARK_STAYS; // an add may still run for it
  if (!mark) return refusal();
  if (mark === 'broken') { // cut off before any PC was asked, and no add uses it again (markedFor)
    const stage = loadingOf(app.dataDir);
    return refusal() ?? (stage === 'filling' ? BEING_ADDED : stage !== 'busy' && dropMark(app.dataDir) ? undefined : MARK_STAYS);
  }
  if (!app.companies) return refusal() ?? (loadingOf(app.dataDir) ? MARK_STAYS : undefined);
  const lock = lockOf(app.companies.dir, mark.key);
  if (!takeLock(lock)) return BEING_ADDED;
  try {
    const removed = refusal(); // looked at under the lock: the tidying removes under it too
    if (removed) return removed;
    const now = readMark(app.dataDir);
    if (!now) return;
    if (typeof now !== 'object' || now.key !== mark.key) return MARK_STAYS;
    const stage = loadingOf(app.dataDir);
    if (stage === 'busy') return MARK_STAYS;
    if (stage === 'asking' && mayHavePlace(now)) return 'This folder is waiting for your other PC. Try adding the company again from your profile menu.';
    if (stage === 'filling' || (stage && !stillEmpty(app.dataDir))) return BEING_ADDED;
    return dropMark(app.dataDir) ? undefined : MARK_STAYS;
  } finally { freeLock(lock); }
}

/** The same before the person's own first run goes on here (settings.update, onboarding.start): refused while the add runs. */
export function claimByHand(app: App): void {
  const refusal = useByHand(app);
  if (refusal) throw new WorkforceError('conflict', refusal);
}

export const NOT_ADDED = 'This company could not be added now. Try again in a moment.';
const unavailable = (text: string) => new WorkforceError('unavailable', text);
