// A tap outlives its window. Its tile, and a Stop from another window of this same user, follow the folder, not the
// last list of offers from another PC. Only an unfinished folder can be stopped; look again after every wait.
// Owns: these local rows and Stop under the add's lock. Never: decides who may tap, or removes a finished company.

import { statfsSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { claimStop, committedLoad, followMarkAt, mayHavePlace } from '../../host/company-loading.ts';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { companyNames, isCompanyId } from '../../shared/model/companies.ts';
import type { Offer } from '../../shared/model/remote.ts';
import { companyFolder, listCompanies } from '../root/companies.ts';
import { profileEntries } from '../root/profiles.ts';
import { followProfile, writeFollowMark } from './follow-folders.ts';
import { freeLock, heldSince, lockFree, lockOf, takeLock } from './follow-lock.ts';

type App = Pick<AppInfo, 'dataDir' | 'companies'>;

/** Even when the other PC is off. A folder is identified by its id and the company it is reserved for together. */
function loads(app: App) {
  const all = listCompanies(app);
  if (!all.some((entry) => entry.loading)) return [];
  const entries = profileEntries(app, all);
  const here = entries.find((entry) => entry.current);
  const own = here?.profile?.id;
  // Peer ids belong to one company, not to the PC. A different window may stop, but cannot repeat its request.
  const retryFrom = (folder: string): string => {
    const visible = entries.filter((entry) => !entry.loading && followProfile(app, entry.id, own, entry.profile?.id));
    const at = visible.findIndex((entry) => entry.folder === folder);
    return at < 0 ? 'The company where you started this request is unavailable. You can only retry it there.'
      : `Open ${companyNames(visible)[at]} and try again from its profile menu.`;
  };
  return entries.flatMap(({ id, loading, label, profile, current }) => {
    if (!id || !loading || !followProfile(app, id, own, profile?.id)) return [];
    const dir = companyFolder(app, id)!;
    const mark = followMarkAt(dir);
    if (!mark) return [];
    const retryHint = !mark.person && loading === 'asking' && mark.asked && mark.from !== here?.folder ? retryFrom(mark.from) : undefined;
    return [{ id, dir, label, loading, mark, current, retryHint }];
  });
}

/** Even a mark from before we saved the issuer can already have a place. */
export function retryOf(app: App, key: string) {
  const rows = loads(app).filter((row) => row.mark.key === key && row.loading === 'asking');
  const original = rows.find((row) => row.mark.asked);
  return { asked: original?.mark.asked, retryHint: original?.retryHint, awaitingPlace: rows.some(({ mark }) => mayHavePlace(mark)) };
}

// A confirmation from before a runtime restart cannot stop the resumed add.
const session = randomBytes(16);
const token = ({ mark, dir, loading }: ReturnType<typeof loads>[number]) =>
  mark.operation && !mark.stop && (!mark.recover || (loading === 'filling' && committedLoad(dir, mark)))
  ? createHash('sha256').update(session).update(mark.operation).digest('hex') : undefined;

// A hint only: never prevent a pull on the basis of a free-space estimate.
function noRoom(dir: string): boolean {
  try {
    const { bavail, bsize } = statfsSync(dir);
    return bavail * bsize < 2 * 1024 ** 3;
  } catch { return false; }
}

export function loadRows(app: App, offered: Offer[], there: Offer[] = [], fromPeer?: (key: string, peer: string) => Offer | undefined): Offer[] {
  const rows = new Map(offered.map((row) => [row.key, row]));
  for (const row of loads(app)) {
    const { id, label, loading, mark } = row;
    const { key } = mark;
    const adding = app.companies && heldSince(lockOf(app.companies.dir, key));
    const named = rows.get(key) ?? there.find((item) => item.key === key);
    const peer = !mark.person && loading === 'asking' && mark.asked;
    const original = peer ? fromPeer?.(key, peer) : named;
    const retryHint = mark.person ? undefined : row.retryHint ?? (peer && fromPeer && !original ? 'The PC you asked is not offering this company now.'
      : loading === 'asking' && original?.ask && (peer || mayHavePlace(mark)) ? 'Your other PC needs to finish the earlier request first.' : undefined);
    const offer = !row.retryHint && original ? original : { key, name: named?.name ?? label, icon: named?.icon, on: '', off: true as const };
    const operation = token(row);
    rows.set(key, { ...offer, ...(adding !== undefined ? { adding } : {}),
      load: { id, stage: loading, ...(mark.person ? { person: true as const } : {}),
        ...(mark.person && loading === 'filling' && noRoom(row.dir) ? { full: true as const } : {}), ...(operation ? { operation } : {}), ...(retryHint ? { retryHint } : {}) } });
  }
  return [...rows.values()];
}

const changed = (): never => { throw new WorkforceError('conflict', 'This company is no longer being added.'); };

/** Keep an unanswered request for an explicit retry. Otherwise remove, including the goodbye. Never delete on a late press. */
export async function stopLoad(app: App, id: string, key: string, operation: string, wake: (dir: string) => Promise<void>, remove: (self: boolean, claim: string) => Promise<unknown>): Promise<void> {
  const check = () => {
    const row = loads(app).find((item) => item.id === id && item.mark.key === key);
    if (!row || !operation || token(row) !== operation) return changed();
    if (row.loading === 'busy') throw new WorkforceError('unavailable', 'This company is busy. Please try again in a moment.');
    return row;
  };
  if (!app.companies || !isCompanyId(id)) return changed();
  check();
  const lock = lockOf(app.companies.dir, key);
  // A second window can stop an ask that is still in flight (profile-pc.ts). Let that tap finish before removing.
  const stop = lock + '.stop';
  if (!takeLock(stop)) throw new WorkforceError('conflict', 'This company is already stopping.');
  try {
    await lockFree(lock);
    if (!takeLock(lock)) return changed();
    try {
      const row = check();
      if (!row.current && row.loading === 'filling') await wake(row.dir);
      const target = check();
      const claim = claimStop(target.dir, key, target.mark.operation!, (mark) => writeFollowMark(target.dir, mark));
      if (!claim) return changed();
      if (claim === 'paused') return;
      try { await remove(target.current, claim.nonce); } finally { claim.release(); }
    } finally { freeLock(lock); }
  } finally { freeLock(stop); }
}
