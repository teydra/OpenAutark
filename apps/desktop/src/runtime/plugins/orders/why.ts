// What an error means for an order: one word that may stand in a report, or that the order is tried again later (offline).
// Owns: that word. Never: what a person reads about it (ui/settings/device-words.ts), or a retry (worker.ts).

import { WorkforceError } from '../../../shared/errors.ts';
import { NotAsOrdered } from '../store/ordered.ts';
import type { Why } from './order.ts';

/** Windows may still have the folder open while it goes, also for the check just before a removal. */
export function heldFolder(error: unknown): boolean {
  return error instanceof Error && ['EBUSY', 'EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '');
}

/** Why it was not done, in the words a report has. What another PC reads says no more than that; this one's log has the rest. */
export function whyOf(error: unknown): Why {
  if (error instanceof NotAsOrdered) return error.why;
  if (!(error instanceof WorkforceError)) return 'other';
  switch (error.code) {
    case 'rate_limited': case 'unavailable': case 'timeout': return 'offline';
    case 'forbidden': return 'out';
    case 'not_found': return 'gone';
    case 'internal': return (error.cause as NodeJS.ErrnoException | undefined)?.code === 'ENOSPC' ? 'space' : 'other';
    default: return 'other';
  }
}
