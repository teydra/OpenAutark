// What a call keeps of a voice that failed: the raw reason in the PC log and on the call's record (CallRecord.voiceFailures).
// The screen gets the plain line (shared/model/voice-line.ts) – with the reason only where its error was marked as one the
// person can act on, which the record remembers, so a device that reports the same miss later gets the same line.
// Owns: that part of the record, and that a voice's line stands once in its chat. Never: words that line or picks a voice.

import { WorkforceError } from '../../../shared/errors.ts';
import type { CallVoiceFailure } from '../../../shared/model/call.ts';
import type { VoiceEngineId } from '../../../shared/model/call-live.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { callRecordOf, callRowId, quiet, writeCallRow } from '../call-row.ts';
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
  const cause = error instanceof WorkforceError && error.cause instanceof Error ? redactSecrets(error.cause.message, []).slice(0, WHY_MAX) : undefined; // the raw reason behind a sentence for the person
  try { s.log.info(event, { ...(call.callId ? { callId: call.callId } : {}), engine, why, ...(cause ? { cause } : {}), ...more }); } catch { /* no log */ }
  const act = (error as { details?: { act?: unknown } } | undefined)?.details?.act === true;
  const failure: CallVoiceFailure = { at: s.clock.now(), engine, why, ...(act ? { act: true as const } : {}) };
  const rowId = call.callId ? callRowId(s, call.conversationId, call.callId) : undefined;
  if (rowId) writeCallRow(s, rowId, (record) => ({ ...record, voiceFailures: [...(record.voiceFailures ?? []), failure].slice(-KEPT) }));
  return shownWhy(failure);
}

/** The newest failure of `engine` in this call. */
export const lastFailure = (s: RuntimeServices, call: FailedCall, engine: VoiceEngineId): CallVoiceFailure | undefined =>
  callRecordOf(s, call.conversationId, call.callId)?.voiceFailures?.filter((failure) => failure.engine === engine).pop();

/** How long a voice line in a chat stands for the same line again (5A13), and how many of the chat's newest rows are read for it. */
export const REPEAT_MS = 30 * 60_000;
export const REPEAT_SCAN = 40;

/** Whether `text` already stands as a status line among `messages` (a chat's newest) since REPEAT_MS. */
export function repeatsRecent(messages: ReadonlyArray<{ kind: string; body: string; createdAt: number }>, text: string, now: number): boolean {
  const same = text.trim();
  return messages.some((message) => message.kind === 'status' && message.body.trim() === same && now - message.createdAt < REPEAT_MS);
}

/**
 * A voice's line in the call's chat, from `agentId`. 5A13 (company-6 1.1.2 #125–#131: "ChatGPT Live didn't connect" seven times in a
 * row): the same line stands once per chat while it is recent – a new call that fails the same way adds nothing the person does not already read.
 */
export function noteOnce(s: RuntimeServices, call: FailedCall, text: string, agentId: string | undefined): void {
  const { callId, conversationId } = call;
  if (repeatsRecent(quiet(() => s.chats.messages(conversationId, { limit: REPEAT_SCAN }), []), text, s.clock.now())) {
    quiet(() => s.log.info('call voice line not repeated', { callId, conversationId }), undefined);
    return;
  }
  try { s.chats.status(conversationId, { type: 'note', text, details: { callId } }, agentId ? { authorId: agentId } : {}); } catch { /* the chat is gone */ }
}

/** What the screen's line may say about it: the reason, if the person can act on it. */
export const shownWhy = (failure: CallVoiceFailure | undefined): string | undefined => (failure?.act ? failure.why : undefined);
