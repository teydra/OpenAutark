// A folder that joined a company has none of its agents until the first lists of its PCs are through, and one of those PCs
// can be off for days. A Manager made here meanwhile would be younger than the join, so he would stay as the company's
// second one. While the company has another PC, its agents are on their way: they come from there.
// Owns: that answer, read from the device rows, which the join writes in its own transaction (numbers/lists.ts). Never:
// makes, retires or fetches an agent (org/service.ts, sync/apply.ts, sync/pull.ts), keeps a note of its own.
import { userHomes } from '../../shared/model/my-id.ts';
import type { Db } from '../db/database.ts';
import { DevicesRepo } from './repo.ts';

/**
 * This PC was added to a company (the one that founded it has no `added_by`), and another PC of the same person is in it,
 * also one not reached yet. A PC of somebody else brings no agents of this person. Without such a PC nobody brings any,
 * and the company starts like one of its own.
 */
export function agentsCome(db: Db): boolean {
  if (!userHomes.on || !db.get('SELECT 1 FROM devices WHERE self = 1 AND added_by IS NOT NULL')) return false;
  return new DevicesRepo(db).list({ kinds: ['pc'] })
    .some((pc) => !pc.self && !pc.revokedAt && pc.status !== 'revoked' && !pc.personId && pc.joinedAs !== 'colleague');
}
