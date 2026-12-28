// "Add to this device" on this very PC (profile-pc.ts followHere), as the new folder's own runtime checks it before it takes
// the other PC's answer (split from service.ts, 27.12.2026): the folder has no company yet, or it goes on with the same
// join that broke off here, and the add that was tapped is still the one that stands in its mark – not stopped, not removed,
// the same company, the same PC and the same place in its list.
// Owns: whether that answer may still come into this folder. Never: writes anything, or asks another PC.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { WorkforceError } from '../../shared/errors.ts';
import { REMOVED_FILE } from '../../shared/model/companies.ts';
import { followMarkAt, unfinishedJoin } from '../../host/company-loading.ts';
import type { Company } from '../company/index.ts';
import type { Db } from '../db/database.ts';
import type { JoinerInfo } from '../devices/pair-proof.ts';
import { joinRefusal, type LocalFollow } from './grant.ts';

export interface FollowGate {
  /** Throws when this folder may not take a company (any more). */
  free(): void;
  /** Throws when the answer is not for the add that stands in the mark; what the grant checks again as it writes. */
  follow(grant: unknown, holder: Pick<JoinerInfo, 'id'>): LocalFollow | undefined;
}

export function followGate(db: Db, company: Pick<Company, 'keys' | 'selfKey'>, dir?: string): FollowGate {
  const { keys, selfKey } = company;
  const changed = (): never => { throw new WorkforceError('conflict', 'This company is no longer being added.'); };
  const operation = dir && followMarkAt(dir)?.operation;
  if (dir && !operation) return changed();
  const recovery = dir ? unfinishedJoin(dir) : undefined;
  const free = (): void => {
    if (dir && recovery) {
      const now = unfinishedJoin(dir);
      if (recovery.onboard || recovery.device !== selfKey || now?.device !== selfKey || now.onboard ||
          recovery.place?.device !== now.place?.device || recovery.place?.user !== now.place?.user) return changed();
      return;
    }
    const refusal = joinRefusal(db, company) ?? (keys.hasStoredRow() ? 'This device has a company of its own already.' : undefined);
    if (refusal) throw new WorkforceError('conflict', refusal);
  };
  return {
    free,
    follow: (grant, holder) => {
      const current = (): void => {
        if (!dir) return;
        const mark = followMarkAt(dir);
        const answer = grant as { company?: { key?: { pub?: unknown } }; me?: { user?: unknown; device?: unknown } };
        if (!mark || mark.stop || existsSync(path.join(dir, REMOVED_FILE)) || mark.operation !== operation || mark.device !== selfKey || mark.holder !== holder.id ||
            mark.key !== answer.company?.key?.pub || (recovery?.place &&
            (answer.me?.user !== recovery.place.user || answer.me?.device !== recovery.place.device))) return changed();
      };
      current();
      return operation ? { operation, check: free, current } : undefined;
    },
  };
}
