// Calls v3 (08.12.2026): the door of a chat's call – what CallLog.start and CallLog.attach ask before a device comes in:
// may the person of this PC be in this chat's call, and is a call running there already (every conversation has one voice
// room: a device that names none comes into it, never a second one beside it). Every way in passes here – calls.start,
// calls.realtimeOpen, the Audio Port, a line said live –, so no caller checks or looks up by itself.
// 21.1.69: and, when the phone asks for it (calls.start `there`), which PC may take a ring: only the one that rang holds the call
// live – its agent speaks there, its call.say reaches it.
// Owns: those questions. Never: the rows' writing (call-log.ts), or which of the person's devices answers, takes a call over or
// moves it (call-attach.ts) – about a ring the door says only which PC of theirs takes it.

import { WorkforceError } from '../../shared/errors.ts';
import { callRecord, callState, type CallDevice, type CallRecord, type CallState } from '../../shared/model/call.ts';
import type { RuntimeServices } from '../contracts.ts';
import { callRowId, quiet, thisPc } from './call-row.ts';
import { personMayJoin } from './live/calls-chat.ts';

/** The rings' list of a chat's call (ring.ts current): it knows the calls running on reachable PCs too. */
export type ListedCall = (conversationId: string) => { callId: string; state: 'ringing' | 'running' } | undefined;

/** Refuses (forbidden) when the person may not be in this chat's call. Every leg here is theirs: window, paired devices, Audio Port. */
export function admit(s: Pick<RuntimeServices, 'db' | 'chats'>, conversationId: string): void {
  const refused = personMayJoin(s, conversationId);
  if (refused) throw new WorkforceError('forbidden', `You cannot be in this call: ${refused}.`, { details: { conversationId } });
}

/**
 * A ring that rang on another PC of the person is not taken here while that PC is reachable: the refusal (conflict) names it
 * (details.rang), so the phone's page can move there – and leaves one log line, so a dropped answer is never silent. Without
 * `there` a PC answers every ring as before; a ring of this PC, or of one that is gone, is answered here.
 */
export function refuseElsewhere(s: RuntimeServices, record: Pick<CallRecord, 'pc'>, state: CallState, callId: string, device: Pick<CallDevice, 'key'>): void {
  const rang = record.pc;
  if (state !== 'ringing' || !rang || rang === thisPc(s) || !quiet(() => s.devices.online(rang), false)) return;
  s.log.info('call answer refused: the call rings on another PC', { callId, device: device.key, rang });
  throw new WorkforceError('conflict', 'This call rings on another PC.', { details: { callId, rang } });
}

/** Whether `callId` is a running call of this chat, by its row (a ring nobody took is not: it is answered by its id). */
export function isRunning(s: Pick<RuntimeServices, 'db' | 'chats' | 'clock'>, conversationId: string, callId: string): boolean {
  const rowId = callRowId(s, conversationId, callId);
  const row = rowId ? quiet(() => s.chats.message(rowId), undefined) : undefined;
  const record = row ? callRecord(row) : undefined;
  return record !== undefined && callState(record, s.clock.now()) === 'running';
}

/** The call running in this chat now: the listed one, else one this PC holds (`here`); undefined: none. */
export function runningCall(s: Pick<RuntimeServices, 'db' | 'chats' | 'clock'>, conversationId: string, listed: ListedCall | undefined, here: Iterable<{ id: string; conversationId: string }>): string | undefined {
  const found = listed?.(conversationId);
  const callId = found?.state === 'running' ? found.callId : [...here].find((call) => call.conversationId === conversationId)?.id;
  return callId && isRunning(s, conversationId, callId) ? callId : undefined;
}
