// The door of a chat's call – what CallLog.start and CallLog.attach ask before a device comes in: may the person of this
// PC be in this chat's call, and is a call running there already (one voice room per conversation, never a second).
// Every way in passes here, so no caller checks by itself. Also, when the phone asks (calls.start `there`), which PC may
// take a ring: only the one that rang holds the call live – its agent speaks there.
// Owns: those questions. Never: the rows' writing (call-log.ts) or who may answer or move (call-attach.ts).

import { WorkforceError } from '../../shared/errors.ts';
import { callState, type CallDevice, type CallRecord, type CallState } from '../../shared/model/call.ts';
import type { RuntimeServices } from '../contracts.ts';
import { removedHere } from '../devices/removed-here.ts';
import { callRecordOf, quiet, thisPc } from './call-row.ts';
import { personMayJoin } from './live/calls-chat.ts';

/** The rings' list of a chat's call (ring.ts current): it knows the calls running on reachable PCs too. */
export type ListedCall = (conversationId: string) => { callId: string; state: 'ringing' | 'running' } | undefined;

/** Refuses (forbidden) when the person may not be in this chat's call. Every leg here is theirs: window, paired devices, Audio Port. A device that was removed from the company has no calls of it any more. */
export function admit(s: Pick<RuntimeServices, 'db' | 'chats'>, conversationId: string): void {
  if (removedHere(s.db)) throw new WorkforceError('forbidden', 'This device was removed from the company, so it can make no calls there.', { details: { conversationId } });
  const refused = personMayJoin(s, conversationId);
  if (refused) throw new WorkforceError('forbidden', `You cannot be in this call: ${refused}.`, { details: { conversationId } });
}

/**
 * A ring that rang on another PC of the person is not taken here while that PC is reachable: the refusal (conflict) names it
 * (details.rang), so the phone's page can move there – and leaves one log line, so a dropped answer is never silent. Without
 * `there` a PC answers every ring; a ring of this PC, or of one that is gone, is answered here.
 */
export function refuseElsewhere(s: RuntimeServices, record: Pick<CallRecord, 'pc'>, state: CallState, callId: string, device: Pick<CallDevice, 'key'>): void {
  const rang = record.pc;
  if (state !== 'ringing' || !rang || rang === thisPc(s) || !quiet(() => s.devices.online(rang), false)) return;
  s.log.info('call answer refused: the call rings on another PC', { callId, device: device.key, rang });
  throw new WorkforceError('conflict', 'This call rings on another PC.', { details: { callId, rang } });
}

/** Whether `callId` is a running call of this chat, by its row (a ring nobody took is not: it is answered by its id). */
export function isRunning(s: Pick<RuntimeServices, 'db' | 'chats' | 'clock'>, conversationId: string, callId: string): boolean {
  const record = callRecordOf(s, conversationId, callId);
  return record !== undefined && callState(record, s.clock.now()) === 'running';
}

/** The call running in this chat now: the listed one, else one this PC holds (`here`); undefined: none. */
export function runningCall(s: Pick<RuntimeServices, 'db' | 'chats' | 'clock'>, conversationId: string, listed: ListedCall | undefined, here: Iterable<{ id: string; conversationId: string }>): string | undefined {
  const found = listed?.(conversationId);
  const callId = found?.state === 'running' ? found.callId : [...here].find((call) => call.conversationId === conversationId)?.id;
  return callId && isRunning(s, conversationId, callId) ? callId : undefined;
}
