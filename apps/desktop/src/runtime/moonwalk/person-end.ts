// What a person reads when their own Moonwalk job cannot begin, and how it ended: the same words for a job in their side panel
// (browser/moon-person.ts) and on their phone (phone/moon-person.ts).
// Owns: those words, the shape of the end, and whether a question may wait for the person. Never: starts, watches or stops a job.

import { WorkforceError } from '../../shared/errors.ts';
import type { MoonwalkEnd, MoonwalkEndKind } from '../../shared/model/moonwalk.ts';
import { blockedUntil } from '../../shared/model/account-order.ts';
import { isUsableState } from '../../shared/model/plan-roles.ts';
import { PAID_FALLBACK_OFF } from '../accounts/paid-lock.ts';
import { profileZone, stampText } from '../context/time.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { MoonHandle } from '../browser/moon-live.ts';
import type { MoonResult } from './job-result.ts';
import { moonSafe, moonSeats, type MoonWork, type MoonWorked } from './work.ts';

/** One job of the person at a time, on whichever screen. */
export const MOON_BUSY = 'Moonwalk is already working for you. Stop that job first.';
const KINDS: Record<MoonResult['end'], MoonwalkEndKind> = {
  answer: 'answer', stopped: 'stopped', limit: 'limit', broke: 'failed',
};

/** How a person's job was ordered. `alone`: in a live call (calls/live/direct-live.ts). They look at the page and hear the voice, and
 *  no answer of theirs reaches the job, so a question would wait for nobody: it ends the job, and the voice says it. */
export interface MoonOrdered { alone?: true }

/** The job's line to the person who ordered it. */
export const talksWith = (live: Pick<MoonHandle, 'ask' | 'listen'>, alone?: true): Pick<MoonWork, 'onAsk' | 'listen' | 'parts' | 'alone'> =>
  (alone ? { listen: live.listen, alone } : { onAsk: live.ask, listen: live.listen, parts: true });

/** Throws in the person's words when no account can run a job now. */
export function personSeats(services: RuntimeServices): void {
  try { moonSeats(services); } catch (error) { throw unseated(services, error); }
}

/** No account can run it now: from when a used-up or paused one works again, else what to connect. */
function unseated(services: RuntimeServices, error: unknown): unknown {
  if (!(error instanceof WorkforceError) || error.details?.moonwalk !== 'no_account') return error;
  const now = services.clock.now();
  const resets = services.accounts.list().filter((account) => account.enabled && isUsableState(account))
    .flatMap((account) => blockedUntil(account, now) ?? []);
  const text = resets.length ? `Your connected AI accounts are paused or at their limit until ${stampText(Math.min(...resets), profileZone(services), now)}. Moonwalk can work again then.`
    : error.details.reason === PAID_FALLBACK_OFF ? 'Only an account that is billed per use could run Moonwalk now, and paid use is off.'
      : 'Moonwalk has no AI account it can use. Connect Claude, ChatGPT or an API key in Settings › Models.';
  return new WorkforceError(error.code, text, { details: error.details });
}

/** The end of a job that worked. `yours`: the person took the screen themselves, said in these words. */
export function endOf(services: RuntimeServices, { result: r, dollars }: MoonWorked, yours?: string): MoonwalkEnd {
  const safe = (value: string): string => moonSafe(services, value);
  return {
    kind: yours ? 'stopped' : KINDS[r.end],
    text: yours ?? safe(r.plain ?? r.answer),
    ...(r.shown && !yours ? { quote: safe(r.shown) } : {}),
    ...(r.question && !yours ? { asked: safe(r.question) } : {}),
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