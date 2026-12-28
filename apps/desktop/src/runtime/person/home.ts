// The user of a folder that is not a company yet (host/user-home.ts): what the screens are told of him, "Create user", and
// what he pressed, kept in the folder's mark so that a start in the middle opens the same screen again.
// - The name is saved before My ID is made, and it is what counts: without a connection, or when the key does not open
//   right now, the user is there all the same, and My ID begins by itself at a later look (start.ts `alone`).
// - "Connect to my other device" stands in the mark only until the person has gone back from it or has a name.
// Owns: those three steps. Never: whether there are such folders at all (shared/model/my-id.ts userHomes), or their end
// (onboarding/user-home.ts).

import { folderKind } from '../../host/home-folder.ts';
import { markIn, writeHome, type HomeBegin, type UserHome } from '../../host/user-home.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { userHomes, type MyIdHome } from '../../shared/model/my-id.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { App } from '../root/person.ts';
import { localProfile, saveProfile } from '../root/profiles.ts';
import type { Press } from './own-screen.ts';
import type { MyIdService } from './service.ts';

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
  return { ...(mark.setup ? { setup: true as const } : {}), ...(mark.begin ? { begin: mark.begin } : {}), ...(name ? { name } : {}) };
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
  if (markOf(app.dataDir)?.begin === 'connect') setBegin(app.dataDir);
}

export async function newUser(s: Pick<RuntimeServices, 'host' | 'settings' | 'log'>, myId: MyIdService, { name, picture }: { name: string; picture?: string }, press: Press): Promise<void> {
  const { app } = s.host;
  if (!markOf(app.dataDir)) throw new WorkforceError('unavailable', 'This device has its user already.');
  if (!name.trim()) throw new WorkforceError('bad_request', 'Type a name.');
  setBegin(app.dataDir, 'new');
  const saved = saveProfile(app, name, picture);
  s.settings.update({ profile: { name: saved.name } });
  try { await myId.first({}, press); } catch (error) {
    // It has one already, or it comes later: the user is saved either way.
    if (!(error instanceof WorkforceError && error.code === 'conflict')) s.log.warn('my id: not made with the new user', { error: String(error) });
  }
}
