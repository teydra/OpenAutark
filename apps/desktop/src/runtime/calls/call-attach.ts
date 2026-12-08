// Calls v3 (08.12.2026, "jedes Gerät von einem User kann joinen"): the one rule for a device coming into a ringing or
// running call. Every way in – calls.start, a realtime session, the Audio Port – goes through CallLog.attach (call-log.ts),
// which asks attachKind; calls.live's `move` (ring.ts) reads the same rule. Join is the default and never evicts anyone;
// answer is for a ringing call; move happens only when asked for AND the caller's proven person (CallDevice.personId, from
// the authenticated connection – rpc/handlers/calls.ts) is the holder's.
// Owns: that rule and the holder's person on a row. Never: the row's writing, the devices in a call or transport.

import { WorkforceError } from '../../shared/errors.ts';
import type { CallDevice, CallRecord, CallState } from '../../shared/model/call.ts';

/** How a device comes into a call: it answers a ring, joins beside the devices in it, or moves the call to itself. */
export type AttachKind = 'answer' | 'join' | 'move';

/**
 * Answer: the call rings – a ring is one agent calling the person (a 1:1 leg), so only a leg that is a proven person
 * answers it. Move: only when the caller asks for it and its proven person is the holder's – never a name or a device
 * label; a holder without one (an older row, the Audio Port) or one who left (holderOut) is never moved. Else join.
 * An ended call: undefined.
 */
export function attachKind(record: Pick<CallRecord, 'personId' | 'holderOut'>, state: CallState, device: Pick<CallDevice, 'personId'>, move: boolean): AttachKind | undefined {
  if (state === 'ringing') return device.personId ? 'answer' : undefined;
  if (state !== 'running') return undefined;
  const mine = device.personId !== undefined && device.personId !== '' && !record.holderOut && record.personId === device.personId;
  return move && mine ? 'move' : 'join';
}

/** What a device in the call hears when it asks for the voice another device has: it stays in, nobody's voice ends. */
export const VOICE_ELSEWHERE = 'This call\'s voice is on another device: you are in the call, and "Move call here" brings the voice to this one.';

/** attachKind, or why the device cannot come in: the call ended (a ring that rang out too), or a ring reaches no person. */
export function attachOrRefuse(record: Pick<CallRecord, 'personId' | 'holderOut'>, state: CallState, device: Pick<CallDevice, 'personId'>, move: boolean, callId: string): AttachKind {
  const kind = attachKind(record, state, device, move);
  if (kind) return kind;
  if (state === 'ringing') throw new WorkforceError('forbidden', 'Only the person answers a ring.', { details: { callId } });
  throw new WorkforceError('conflict', 'The call already ended.', { details: { callId } });
}

/** A row (or leg) as `device` holds it: its proven person, or none – an earlier holder's never carries over. */
export function heldBy<T extends { personId?: string }>(row: T, device: Pick<CallDevice, 'personId'>): T {
  const out = { ...row };
  if (device.personId) out.personId = device.personId; else delete out.personId;
  return out;
}
