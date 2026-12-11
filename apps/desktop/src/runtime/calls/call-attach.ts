// Calls v3 (08.12.2026, "jedes Gerät von einem User kann joinen"): the one rule for a device coming into a ringing or
// running call. Every way in – calls.start, a realtime session, the Audio Port – goes through CallLog.attach (call-log.ts),
// which asks attachKind. 3.1.182 (owner 10.12.2026: no "Move call here" box – every device simply joins): Join is the only
// way in a person sees. All of the person's devices stay in the call (owner 19.11.2026: e.g. the PC shows its screen while
// the phone talks), but their sound is on one of them: the person's explicit Join (`handoff: true`, askedKind below) takes the call (its voice comes along) and
// their earlier device stays in as a quiet leg – mic off, no playback, its screen or camera still shown – so two of their
// devices in one room never echo. Its call button takes the sound back; a hang-up on the device with the sound ends their
// quiet legs too (a lost connection hands the call on to the next device, owner 19.11.2026). Anyone else joins beside with their own sound. Answer is for a ringing call. The person is the proven
// one (CallDevice.personId, from the authenticated connection – rpc/handlers/calls.ts), never a name or a device label.
// Owns: that rule, the quiet legs and the holder's person on a row. Never: the row's writing, transport or audio.

import { WorkforceError } from '../../shared/errors.ts';
import type { CallDevice, CallJoin, CallRecord, CallState } from '../../shared/model/call.ts';

/** How a device comes into a call: it answers a ring, takes its person's own call, or joins beside the devices in it. */
export type AttachKind = 'answer' | 'join' | 'take';

/**
 * Answer: the call rings – a ring is one agent calling the person (a 1:1 leg), so only a leg that is a proven person
 * answers it. Take: the call runs and the device's proven person is the holder's – a holder without one (an older row,
 * the Audio Port) or one who left (holderOut) is never taken. Else join. An ended call: undefined.
 */
export function attachKind(record: Pick<CallRecord, 'personId' | 'holderOut'>, state: CallState, device: Pick<CallDevice, 'personId'>): AttachKind | undefined {
  if (state === 'ringing') return device.personId ? 'answer' : undefined;
  if (state !== 'running') return undefined;
  const mine = device.personId !== undefined && device.personId !== '' && !record.holderOut && record.personId === device.personId;
  return mine ? 'take' : 'join';
}

/**
 * Meetings 10.12.2026: a take moves the call and the person's sound, so only the explicit Join may ask it (`handoff: true` – the call
 * button's tap, calls.start). Without it – a speech line, a reconnect, the Audio Port – a device of the holder's person comes in as a
 * join and the sound stays where it is.
 */
export const askedKind = (kind: AttachKind, handoff: boolean | undefined): AttachKind => (kind === 'take' && handoff !== true ? 'join' : kind);

/** What a device of another person hears when it asks for the voice the call already runs: it is in the call beside it. */
export const VOICE_ELSEWHERE = 'This call\'s voice runs on another device: you are in the call beside it.';

/** attachKind, or why the device cannot come in: the call ended (a ring that rang out too), or a ring reaches no person. */
export function attachOrRefuse(record: Pick<CallRecord, 'personId' | 'holderOut'>, state: CallState, device: Pick<CallDevice, 'personId'>, callId: string): AttachKind {
  const kind = attachKind(record, state, device);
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

/** 3.1.182: the holder a take keeps in the call as its person's quiet leg – how the row names it among `joined`. */
export function quietHolder(record: Pick<CallRecord, 'participant' | 'name' | 'pc' | 'person' | 'personId'>): CallJoin {
  const { participant, name, pc, person, personId } = record;
  return { participant, name, ...(pc ? { pc } : {}), ...(person ? { person } : {}), ...(personId ? { personId } : {}) };
}

/** 3.1.182: the quiet legs among `joined` – devices of the holder's own proven person (their sound is on the holder). */
export function quietLegs<T extends { device: Pick<CallDevice, 'personId'> }>(holder: Pick<CallDevice, 'personId'>, joined: readonly T[]): T[] {
  return holder.personId ? joined.filter((member) => member.device.personId === holder.personId) : [];
}
