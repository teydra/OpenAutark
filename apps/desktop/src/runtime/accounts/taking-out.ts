// A plan leaves a company in steps: its running sign-in ends, its row goes, then its login files. A plan of the same login
// that arrives from another PC in between (removed there and signed in to again while this PC was off) would be taken for the
// one that is leaving, or lose its login with that one's files. So it waits: the sync asks for it again.
// Owns: which CLIs' plans are being taken out of a company right now. Never: takes one out itself, or keeps anything beyond that.

import type { ProviderId } from '../../shared/model/providers.ts';
import type { Db } from '../db/database.ts';

const running = new WeakMap<Db, Map<ProviderId, number>>(); // per company: each has its own database

/** Runs `work`, which takes plans of `providers` out of the company of `db`; until it ended, failed or not, none of theirs arrives. */
export async function takingOut<T>(db: Db, providers: readonly ProviderId[], work: () => Promise<T>): Promise<T> {
  const counts = running.get(db) ?? new Map<ProviderId, number>();
  running.set(db, counts);
  for (const provider of providers) counts.set(provider, (counts.get(provider) ?? 0) + 1);
  try { return await work(); } finally {
    for (const provider of providers) counts.set(provider, counts.get(provider)! - 1);
  }
}

/** Whether a plan of `provider` is being taken out of this company right now. */
export const isTakingOut = (db: Db, provider: ProviderId): boolean => (running.get(db)?.get(provider) ?? 0) > 0;
