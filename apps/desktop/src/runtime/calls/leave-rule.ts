// 3.1.184 (owner 10.12.2026: a call is like WhatsApp, a meeting like Google Meet) – whether a leave ends the call's row, the
// one rule for it. Every way to hang up (a page, a phone, a closing connection) is calls.end, and call-log.ts asks here:
// no page decides it. A room is a meeting: never over while a person is in. A chat of exactly two people (agents do not
// count) is a call between them: one person's hang-up ends it for both. Every other call ends with the last person.
// Owns: that rule and reading its facts. Never: the row's writing, the devices or transport.

import type { CallJoin, CallRecord } from '../../shared/model/call.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { OpenCall } from './call-members.ts';
import { quiet } from './call-row.ts';

/** A leave as the rule sees it: the legs still in, and the person who hung up (absent: no hang-up, e.g. a lost connection). */
export interface Leave { stillIn: readonly Pick<CallJoin, 'personId'>[]; hungUp?: string }
export interface LeaveChat { room: boolean; people: number }

export function leaveEnds(call: Leave, chat: LeaveChat): boolean {
  if (!call.stillIn.length) return true; // the last person left
  if (chat.room) return false;
  return chat.people === 2 && call.hungUp !== undefined && !call.stillIn.some((leg) => leg.personId === call.hungUp);
}

/** The holder of an open call of this PC leaves: still in are the devices joined beside it, here and on other PCs. */
export function holderLeave(call: OpenCall, record: Pick<CallRecord, 'joined'> | undefined, dropped: boolean): Leave {
  return { stillIn: [...call.joined.map((member) => member.device), ...(record?.joined ?? [])], ...(dropped ? {} : { hungUp: call.holder.device.personId }) };
}

/** A leave note was written into the row: still in are its holder, unless it left (holderOut), and the devices beside it. */
export function notedLeave(record: Pick<CallRecord, 'personId' | 'holderOut' | 'joined'>, noted: { device: Pick<CallJoin, 'personId'>; hungUp: boolean }): Leave {
  return { stillIn: [...(record.holderOut ? [] : [{ personId: record.personId }]), ...(record.joined ?? [])], ...(noted.hungUp ? { hungUp: noted.device.personId } : {}) };
}

export function leaveChat(s: Pick<RuntimeServices, 'chats'>, conversationId: string): LeaveChat {
  return {
    room: quiet(() => s.chats.get(conversationId)?.settings.room === true, false),
    people: quiet(() => s.chats.members(conversationId), []).filter((member) => member.kind === 'human' && member.leftAt === undefined).length,
  };
}
