// Whether and why a turn's attempt is tried again (the loop itself: agents/turn.ts).
// Owns: the one list of reasons, the most attempts, and naming an attempt whose program Android ended on a phone.
// Never: picks an account or a model, runs an attempt.
import type { RuntimeServices } from '../contracts.ts';
import { accountFailure } from '../accounts/failure.ts';
import { isDeclined } from '../engines/shared.ts';
import { PROGRAM_ENDED, turnOwners } from '../system/phone-programs.ts';
import { canFailover } from './turn-attempt.ts';
import type { AttemptResult, RoutedTurn, TurnRequest } from './turn-types.ts';

/** The engine says its native session cannot continue (context window full, thread gone). */
export function sessionEnded(attempt: AttemptResult): boolean {
  return attempt.result.stop === 'error' && attempt.result.error?.details?.rebase === true;
}

/** Most attempts of one turn – the first, one session renewal and failovers; routing normally runs out of accounts long before. */
export const MAX_ATTEMPTS = 8;

/**
 * Why a turn's attempt is tried again – the one list; undefined: the attempt stands. Nothing after the signal aborts; a session
 * that cannot continue is renewed once, only before any tool ran; an account failure (accounts/failure.ts) fails over – before
 * any tool or after tools whose effects are all known (`known`), never after an unknown effect. A program Android ended on a
 * phone starts once more on the same account (`again`: it did), under the same rule.
 */
export type RetryWhy = 'session' | 'ended' | 'declined' | 'gone' | 'limit' | 'unavailable';
export function retryWhy(attempt: AttemptResult, signal: AbortSignal, known: boolean, renewed: boolean, again = false): RetryWhy | undefined {
  if (!renewed && sessionEnded(attempt) && attempt.toolCalls === 0 && !signal.aborted) return 'session';
  if (!canFailover(attempt, signal, known)) return undefined;
  if (attempt.result.error?.details?.androidEnded === true) return again ? undefined : 'ended'; // another account's program would end the same way
  if (isDeclined(attempt.result.error)) return 'declined';
  const failure = accountFailure(attempt.result);
  return failure === 'gone' || failure === 'limit' ? failure : 'unavailable';
}

/** On a phone: an attempt whose program Android ended says so, and its account has done nothing wrong (accounts/failure.ts `local`). */
export async function byAndroid(services: RuntimeServices, turn: RoutedTurn, request: TurnRequest, since: number, attempt: AttemptResult): Promise<AttemptResult> {
  const error = attempt.result.error;
  if (!services.phonePrograms || error?.code !== 'unavailable' || request.signal.aborted) return attempt;
  if (!await services.phonePrograms.lost(turnOwners(request.runId, turn.account.id), since)) return attempt;
  return { ...attempt, result: { ...attempt.result, error: { ...error, message: PROGRAM_ENDED, details: { ...error.details, local: true, androidEnded: true } } } };
}
