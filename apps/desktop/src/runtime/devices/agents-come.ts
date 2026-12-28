// A folder that joined a company has none of its agents until the first lists of its PCs are through, and one of those PCs
// can be off for days. A Manager made here meanwhile would be younger than the join, so he would stay as the company's
// second one. While the company has another PC, its agents are on their way: they come from there. The person sees which PCs
// that are and can start without them (onboarding/service.ts startWithout): the company can then have two Managers.
// Owns: that answer, the note a join leaves in its own transaction (company/joined.ts), and the note that the person waits no
// longer. Never: makes, retires or fetches an agent (org/service.ts, sync/apply.ts, sync/pull.ts).
import { userHomes } from '../../shared/model/my-id.ts';
import type { Db } from '../db/database.ts';
import { KvRepo } from '../store/kv.ts';
import { DevicesRepo } from './repo.ts';

const JOINED = { ns: 'company.state', key: 'joinedHere' } as const;
const WITHOUT = { ns: 'company.state', key: 'startedWithout' } as const;

/**
 * This PC takes the lists of a company. The device rows alone cannot say it: a PC that was removed and is let in again under
 * the number it had can stand there without who added it, like the one that founded the company. Written also while homes are
 * off, where nobody reads it: a join from then can't be told later.
 */
export function noteJoinedHere(db: Db, now: number): void {
  new KvRepo(db).set(JOINED.ns, JOINED.key, true, now);
}

/** No other PC let this one in: the company began here. A join from before the note is known by its device row. */
export function foundedHere(db: Db): boolean {
  return !new KvRepo(db).has(JOINED.ns, JOINED.key) && !db.get('SELECT 1 FROM devices WHERE self = 1 AND added_by IS NOT NULL');
}

/**
 * The PCs this one's agents come from: it was added to a company, and any other PC of that company it keeps in step with is
 * one, also when not reached yet – the person's own as well as their employer's. Not the PC of somebody who joined this one,
 * nor a colleague's, which shares no data. Without such a PC nobody brings any, and the company starts like one of its own.
 */
export function agentsFrom(db: Db): string[] {
  if (!userHomes.on || foundedHere(db) || new KvRepo(db).has(WITHOUT.ns, WITHOUT.key)) return [];
  return new DevicesRepo(db).list({ kinds: ['pc'] })
    .filter((pc) => !pc.self && !pc.revokedAt && pc.status !== 'revoked' && !pc.personId && pc.joinedAs !== 'colleague')
    .map((pc) => pc.name);
}

export function agentsCome(db: Db): boolean {
  return agentsFrom(db).length > 0;
}

/** The person starts without them. */
export function startWithoutThem(db: Db, now: number): void {
  new KvRepo(db).set(WITHOUT.ns, WITHOUT.key, true, now);
}
