// What a person reads when their own Moonwalk job cannot begin, and how it ended: the same words for a job in their side panel
// (browser/moon-person.ts) and on their phone (phone/moon-person.ts).
// Owns: those words and the shape of the end. Never: starts, watches or stops a job.

import { WorkforceError } from '../../shared/errors.ts';
import type { MoonwalkEnd, MoonwalkEndKind } from '../../shared/model/moonwalk.ts';
import { quotaResetAt } from '../../shared/model/plan-quota.ts';
import { PAID_FALLBACK_OFF } from '../accounts/paid-lock.ts';
import { profileZone, stampText } from '../context/time.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { MoonResult } from './job-result.ts';
import { moonSafe, moonSeats, type MoonWorked } from './work.ts';

/** One job of the person at a time, on whichever screen. */
export const MOON_BUSY = 'Moonwalk is already working for you. Stop that job first.';
/** So long a step that sends or deletes stands there before it goes: "Go on now" skips it, Stop ends the job. */
export const REVIEW_MS = 5000;

const KINDS: Record<MoonResult['end'], MoonwalkEndKind> = {
  answer: 'answer', pressed: 'stopped', ready: 'ready', stopped: 'stopped', limit: 'limit', broke: 'failed',
};

/** Throws in the person's words when no account can run a job now. */
export function personSeats(services: RuntimeServices): void {
  try { moonSeats(services); } catch (error) { throw unseated(services, error); }
}

/** No account can run it now: from when a used-up Claude plan works again, else what is missing. */
function unseated(services: RuntimeServices, error: unknown): unknown {
  if (!(error instanceof WorkforceError) || error.details?.moonwalk !== 'no_account') return error;
  const now = services.clock.now();
  const resets = services.accounts.list().filter((account) => account.enabled && account.provider === 'claude')
    .flatMap((account) => quotaResetAt(account.limits, now) ?? []);
  const text = resets.length ? `Your Claude plan is at its limit until ${stampText(Math.min(...resets), profileZone(services), now)}. Moonwalk can work again then.`
    : error.details.reason === PAID_FALLBACK_OFF ? 'Only an account that is billed per use could run Moonwalk now, and paid use is off.'
      : 'Moonwalk needs a Claude account that can work now. You can connect one in Settings › Models.';
  return new WorkforceError(error.code, text, { details: error.details });
}

/** The end of a job that worked. `yours`: the person took the screen themselves, said in these words. */
export function endOf(services: RuntimeServices, { result: r, dollars }: MoonWorked, yours?: string): MoonwalkEnd {
  const safe = (value: string): string => moonSafe(services, value);
  return {
    kind: yours ? 'stopped' : KINDS[r.end],
    text: yours ?? safe(r.plain ?? r.answer),
    ...(r.shown && !yours ? { quote: safe(r.shown) } : {}),
    did: r.did.map(safe),
    ...(r.url ? { url: safe(r.url) } : {}),
    ms: r.ms,
    ...(dollars > 0 ? { dollars } : {}), // a plan or a free model has no price to show
    ...(yours ? { yours: true } : {}),
  };
}

/** The end of a job that never got to work: the person's stop, their hand on the screen, or what went wrong. */
export function failedEnd(services: RuntimeServices, error: unknown, how: { stopped: boolean; yours?: string }): MoonwalkEnd {
  const yours = how.stopped ? undefined : how.yours;
  const known = unseated(services, error);
  const text = how.stopped ? 'You stopped it.' : yours ?? moonSafe(services, known instanceof Error ? known.message : String(known));
  return { kind: how.stopped || yours ? 'stopped' : 'failed', text, did: [], ms: 0, ...(yours ? { yours: true } : {}) };
}