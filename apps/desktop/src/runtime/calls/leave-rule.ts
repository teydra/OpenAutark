// Whether a leave ends the call's row, the one rule for it: every way to hang up is calls.end, and call-log.ts asks here.
// A room is a meeting: never over while a person is in. A chat of exactly two people (agents do not
// count) is a call between them: one person's hang-up ends it for both. Not while the Audio Port is in, also as
// the voice's seat in an outside meeting: who talks there goes on. Every other call ends with the last leg.
// Owns: that rule and reading its facts. Never: the row's writing, the devices or transport.

import { AUDIO_PORT_LEG, isNobodysKey, isNobodysLeg, type CallJoin, type CallRecord } from '../../shared/model/call.ts';
import { isMeeting } from '../../shared/model/meeting.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { OpenCall } from './call-members.ts';
import { quiet } from './call-row.ts';

/** A leave as the rule sees it: the legs still in, and the person who hung up (absent: no hang-up, e.g. a lost connection). */
export interface Leave { stillIn: readonly (Pick<CallJoin, 'personId'> & Partial<Pick<CallJoin, 'participant'>>)[]; hungUp?: string }
export interface LeaveChat { room: boolean; people: number }

const legs = (record: Pick<CallRecord, 'joined'> | undefined): CallJoin[] => (record?.joined ?? []).filter((leg) => !isNobodysLeg(leg));
/** By its key, never by a missing personId: a person's leg has none in an older row (CallRecord.personId). */
const isPort = (leg: Partial<Pick<CallJoin, 'participant'>>): boolean => leg.participant === `device:${AUDIO_PORT_LEG}`;

export function leaveEnds(call: Leave, chat: LeaveChat): boolean {
  if (!call.stillIn.length) return true; // the last person left
  if (chat.room) return false;
  return chat.people === 2 && call.hungUp !== undefined && !call.stillIn.some((leg) => leg.personId === call.hungUp || isPort(leg));
}

/** The holder of an open call of this PC leaves: still in are the devices joined beside it, here and on other PCs. */
export function holderLeave(call: OpenCall, record: Pick<CallRecord, 'joined'> | undefined, dropped: boolean): Leave {
  return { stillIn: [...call.joined.map((member) => member.device).filter((device) => !isNobodysKey(device.key)).map((device) => ({ participant: `device:${device.key}`, personId: device.personId })), ...legs(record)], ...(dropped ? {} : { hungUp: call.holder.device.personId }) };
}

/** A leave note was written into the row: still in are its holder, unless it left (holderOut), and the devices beside it. */
export function notedLeave(record: Pick<CallRecord, 'participant' | 'personId' | 'holderOut' | 'joined'>, noted: { device: Pick<CallJoin, 'personId'>; hungUp: boolean }): Leave {
  return { stillIn: [...(record.holderOut ? [] : [{ participant: record.participant, personId: record.personId }]), ...legs(record)], ...(noted.hungUp ? { hungUp: noted.device.personId } : {}) };
}

export function leaveChat(s: Pick<RuntimeServices, 'chats'>, conversationId: string): LeaveChat {
  return {
    room: quiet(() => isMeeting(s.chats.get(conversationId)?.settings ?? {}), false),
    people: quiet(() => s.chats.members(conversationId), []).filter((member) => member.kind === 'human' && member.leftAt === undefined).length,
  };
}
