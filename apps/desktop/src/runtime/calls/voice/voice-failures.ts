// What a call keeps of a voice that failed: the raw reason in the PC log and on the call's record (CallRecord.voiceFailures).
// The screen gets the plain line (shared/model/voice-line.ts) – with the reason only where its error was marked as one the
// person can act on, which the record remembers, so a device that reports the same miss later gets the same line.
// Owns: that part of the record. Never: writes a chat line or picks a voice.

import { callRecord, type CallRecord, type CallVoiceFailure } from '../../../shared/model/call.ts';
import type { VoiceEngineId } from '../../../shared/model/call-live.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { callRowId, quiet, writeCallRow } from '../call-row.ts';
import { redactSecrets } from './login-token.ts';

const KEPT = 10;
const WHY_MAX = 300;

/** A call by its id and chat (`callId` '': no call opened yet – the log alone keeps the reason). */
export interface FailedCall { callId: string; conversationId: string }

/**
 * `engine` failed in this call: `event` and the raw reason go to the log, the reason onto the call's record.
 * Returns what the screen's line may say about it (shownWhy).
 */
export function voiceFailed(s: RuntimeServices, event: string, call: FailedCall, engine: VoiceEngineId, error: unknown, more: Record<string, unknown> = {}): string | undefined {
  const why = redactSecrets(error instanceof Error ? error.message : String(error), []).slice(0, WHY_MAX);
  try { s.log.info(event, { ...(call.callId ? { callId: call.callId } : {}), engine, why, ...more }); } catch { /* no log */ }
  const act = (error as { details?: { act?: unknown } } | undefined)?.details?.act === true;
  const failure: CallVoiceFailure = { at: s.clock.now(), engine, why, ...(act ? { act: true as const } : {}) };
  const rowId = call.callId ? callRowId(s, call.conversationId, call.callId) : undefined;
  if (rowId) writeCallRow(s, rowId, (record) => ({ ...record, voiceFailures: [...(record.voiceFailures ?? []), failure].slice(-KEPT) }));
  return shownWhy(failure);
}

/** The call's record as its row holds it now. */
export function recordNow(s: RuntimeServices, call: FailedCall): CallRecord | undefined {
  const rowId = call.callId ? callRowId(s, call.conversationId, call.callId) : undefined;
  const row = rowId ? quiet(() => s.chats.message(rowId), undefined) : undefined;
  return row ? callRecord(row) : undefined;
}

/** The newest failure of `engine` in this call. */
export const lastFailure = (s: RuntimeServices, call: FailedCall, engine: VoiceEngineId): CallVoiceFailure | undefined =>
  recordNow(s, call)?.voiceFailures?.filter((failure) => failure.engine === engine).pop();

/** What the screen's line may say about it: the reason, if the person can act on it. */
export const shownWhy = (failure: CallVoiceFailure | undefined): string | undefined => (failure?.act ? failure.why : undefined);
