// The one rule for a device coming into a ringing or running call; every way in goes through CallLog.attach (call-log.ts),
// which asks attachKind. All of a person's devices stay in the call, but their sound is on one: the explicit Join
// (`handoff: true`) takes the call and the earlier device stays as a quiet leg (mic off, no playback, screen/camera still
// shown), so two devices in one room never echo. A hang-up on the sound device ends the quiet legs too; a lost connection
// hands the call on. Anyone else joins beside with their own sound. Answer is for a ringing call. The person is the proven
// one (CallDevice.personId, from the authenticated connection), never a name or a device label.
// Owns: that rule, the quiet legs and the holder's person on a row. Never: the row's writing, transport or audio.

import { WorkforceError } from '../../shared/errors.ts';
import { callHolder, callState, type CallDevice, type CallJoin, type CallRecord, type CallState } from '../../shared/model/call.ts';
import { audioEpoch, soundLeg } from '../../shared/model/call-audio.ts';
import { samePhone } from '../../shared/model/same-phone.ts';

/** How a device comes into a call: it answers a ring, takes its person's own call, or joins beside the devices in it. */
export type AttachKind = 'answer' | 'join' | 'take';

/** What a take gave: the call, its holder now, whether it answered a ring, and the row as it reads now. */
export interface Taken { callId: string; holder: string; answered: boolean; record: CallRecord }

/** What attach() did: its kind, how the call names the device, and – answer or take – the take. */
export interface Attached { kind: AttachKind; callId: string; holder: string; taken?: Taken }

/** Whether the device's proven person holds the running call, on this device or another of theirs; one who left (holderOut) holds it no more. */
const ownCall = (record: Pick<CallRecord, 'personId' | 'holderOut'>, device: Pick<CallDevice, 'personId'>): boolean =>
  device.personId !== undefined && device.personId !== '' && !record.holderOut && record.personId === device.personId;

/**
 * Answer: the call rings – a ring is one agent calling the person (a 1:1 leg), so only a leg that is a proven person
 * answers it. Take: the call runs and the device's proven person is the holder's – a holder without one (an older row,
 * the Audio Port) or one who left (holderOut) is never taken. Else join. An ended call: undefined.
 */
export function attachKind(record: Pick<CallRecord, 'personId' | 'holderOut'>, state: CallState, device: Pick<CallDevice, 'personId'>): AttachKind | undefined {
  if (state === 'ringing') return device.personId ? 'answer' : undefined;
  if (state !== 'running') return undefined;
  return ownCall(record, device) ? 'take' : 'join';
}

/**
 * Whether Call on `device` (`who` in the call) means the Join of its person's own call: it sits quiet in it, and the PC that
 * holds it is out of reach (`seen`), so the call stands in no list (ring.ts goesOn) and Join is offered nowhere. While that
 * PC is seen, a start without the call's id never takes the sound back.
 */
export const callMeansJoin = (record: CallRecord | undefined, now: number, device: Pick<CallDevice, 'personId'>, who: string, seen: (pc: string) => boolean): boolean =>
  record?.pc !== undefined && !seen(record.pc) && callHolder(record) !== who && attachKind(record, callState(record, now), device) === 'take';

/**
 * 7.1.14: whether Call on `device` (`who` in the call) finds its person's sound on another device of theirs, whoever holds the
 * call (7.1.16): then it opens no microphone beside that one. A phone the call names on the PC it was on before is this phone
 * (same-phone.ts). `asks` (Member.asks): it asked for the sound itself, and a row of that epoch does not know it yet.
 */
export function soundOnOther(record: CallRecord, device: Pick<CallDevice, 'key' | 'personId'>, who: string, asks?: number): boolean {
  const has = device.personId && asks !== audioEpoch(record) ? soundLeg(record, device.personId) : undefined;
  return has !== undefined && has !== who && !samePhone({ participant: has.slice(has.indexOf('/') + 1) }, { participant: `device:${device.key}` });
}

/**
 * A take moves the call and the person's sound, so only the explicit Join may ask it (`handoff: true`). Without it – a speech
 * line, a reconnect, the Audio Port – a device of the holder's person joins and the sound stays where it is.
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

/** The holder a take keeps in the call as its person's quiet leg – how the row names it among `joined`. `quiet` tells its page that this was a take: its voice ends there, while a device that comes back beside the new holder talks on. */
export function quietHolder(record: Pick<CallRecord, 'participant' | 'name' | 'pc' | 'person' | 'personId' | 'signs'>): CallJoin {
  const { participant, name, pc, person, personId } = record;
  return { participant, name, ...(pc ? { pc } : {}), ...(person ? { person } : {}), ...(personId ? { personId } : {}), ...(record.signs === callHolder(record) ? { signs: true } : {}), quiet: true };
}

/** The quiet legs among `joined` – devices of the holder's own proven person (their sound is on the holder). */
export function quietLegs<T extends { device: Pick<CallDevice, 'personId'> }>(holder: Pick<CallDevice, 'personId'>, joined: readonly T[]): T[] {
  return holder.personId ? joined.filter((member) => member.device.personId === holder.personId) : [];
}
