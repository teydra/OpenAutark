// The user of a folder that is not a company yet (host/user-home.ts): what the screens are told of him, "Create user", and
// what he pressed, kept in the folder's mark so that a start in the middle opens the same screen again.
// - The name is saved before My ID is made, and it is what counts: without a connection, or when the key does not open
//   right now, the user is there all the same, and My ID begins by itself at a later look (start.ts `alone`).
// - "Connect to my other device" stands in the mark only until the person has gone back from it or has a name.
// - A confirmed link has a device name, not a person name; ask for the latter before opening the user's menu.
// Owns: those steps. Never: whether there are such folders at all (shared/model/my-id.ts userHomes), or their end
// (onboarding/user-home.ts).

import { folderKind } from '../../host/home-folder.ts';
import { markIn, writeHome, type HomeBegin, type UserHome } from '../../host/user-home.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { userHomes, type MyIdHome } from '../../shared/model/my-id.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { App } from '../root/person.ts';
import { checkProfile, linkReservation } from '../root/local-users.ts';
import { localProfile, saveProfile } from '../root/profiles.ts';
import type { Press } from './own-screen.ts';
import type { MyIdService } from './service.ts';
import { hasLinkedId } from './store.ts';

/** The mark goes before a company can begin, so while it stands and the folder cannot be read for a moment, it still counts. */
function markOf(dir: string): UserHome | undefined {
  if (!userHomes.on || folderKind(dir) === 'company') return undefined;
  // Not readable just now: whether there is a home is then not known, and the screens ask again.
  try { return markIn(dir); } catch { throw new WorkforceError('unavailable', 'This device could not read who uses it. Try again.'); }
}

export function homeHere(app: App): MyIdHome | undefined {
  const mark = markOf(app.dataDir);
  if (!mark) return undefined;
  let name: string | undefined;
  try { name = localProfile(app)?.name.trim(); } catch { /* asked again */ }
  const needsName = !name && linkedDraft(app, mark.user);
  return { ...(needsName ? { needsName: true as const } : {}), ...(mark.setup ? { setup: true as const } : {}), ...(mark.begin ? { begin: mark.begin } : {}), ...(name ? { name } : {}) };
}

function linkedDraft(app: App, user: string): boolean {
  const dir = app.companies?.dir;
  return !!dir && linkReservation(dir, user) && hasLinkedId(dir, user);
}

/** A deliberate New company choice while reopening a linked user's unfinished name form. */
export function resumeLinkSetup(app: App, user: string): void {
  const mark = markOf(app.dataDir);
  if (mark?.user !== user || !homeHere(app)?.needsName) throw new WorkforceError('not_found', 'Choose an unfinished linked user.');
  writeHome(app.dataDir, { user: mark.user, begin: 'connect', setup: true });
}

function setBegin(dir: string, begin?: HomeBegin): void {
  const mark = markOf(dir);
  if (mark && mark.begin !== begin) writeHome(dir, { user: mark.user, ...(begin ? { begin } : {}) });
}

/** A request of a user who has a name already is not his beginning. */
export function beginConnect(app: App): void {
  if (!homeHere(app)?.name) setBegin(app.dataDir, 'connect');
}

export function endConnect(app: App): void {
  const mark = markOf(app.dataDir);
  if (mark?.begin === 'connect' && !linkedDraft(app, mark.user)) setBegin(app.dataDir);
}

export async function newUser(s: Pick<RuntimeServices, 'host' | 'settings' | 'log'>, myId: MyIdService, { name, picture }: { name: string; picture?: string }, press: Press): Promise<void> {
  const { app } = s.host;
  const mark = markOf(app.dataDir);
  if (!mark) throw new WorkforceError('unavailable', 'This device has its user already.');
  if (!name.trim()) throw new WorkforceError('bad_request', 'Type a name.');
  checkProfile(name, picture);
  const linked = linkedDraft(app, mark.user);
  if (!linked) {
    if (app.companies && linkReservation(app.companies.dir, mark.user) && !myId.joinCancel(press)) throw new WorkforceError('conflict', 'Wait for My ID to finish connecting.');
    setBegin(app.dataDir, 'new');
  }
  const saved = saveProfile(app, name, picture);
  s.settings.update({ profile: { name: saved.name } });
  if (linked) return; // the linked device stays in its existing My ID; keep any New company intent
  try { await myId.first({}, press); } catch (error) {
    // It has one already, or it comes later: the user is saved either way.
    if (!(error instanceof WorkforceError && error.code === 'conflict')) s.log.warn('my id: not made with the new user', { error: String(error) });
  }
}
