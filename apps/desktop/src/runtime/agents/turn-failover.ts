// Retrying a failed turn on another account.
// Owns: eligibility after a completed attempt. Never: selects an account or retries a tool.
import { accountFailure } from '../accounts/failure.ts';
import type { AttemptResult } from './turn-types.ts';

/**
 * Errors worth one retry on another account/model – an account failure (accounts/failure.ts): before
 * any tool call, or (PR3) after tool calls when every effect is known (`effectsKnown`) – the
 * continuation then gets them as its recap.
 */
export function canFailover(attempt: AttemptResult, signal: AbortSignal, effectsKnown = false): boolean {
  if (signal.aborted || (attempt.toolCalls > 0 && !effectsKnown)) return false;
  return accountFailure(attempt.result) !== undefined;
}
