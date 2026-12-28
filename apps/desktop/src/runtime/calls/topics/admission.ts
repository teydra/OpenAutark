// A yes is for one identity in one running meeting, not membership. The holder checks
// incoming join notes too: an older peer can't skip the door by writing a leg.
// Owns: volatile grants and the synchronous entry check. Never: chooses who gets a yes.

import { WorkforceError } from '../../../shared/errors.ts';
import { callDevices, isNobodysLeg, type CallJoin, type CallRecord } from '../../../shared/model/call.ts';
import { roomEntry } from '../../../shared/model/room-topics.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { ownerPersonId, quiet, thisPc } from '../call-row.ts';

type Scope = Pick<RuntimeServices, 'db' | 'chats'>;
type Kind = 'agent' | 'person';
const grants = new WeakMap<object, Map<string, Set<string>>>();
const key = (chat: string, call: string) => JSON.stringify([chat, call]);

export function grantRoom(s: Scope, chat: string, call: string, kind: Kind, id: string): void {
  if (!call || !id) return;
  const rooms = grants.get(s.db) ?? new Map<string, Set<string>>();
  grants.set(s.db, rooms);
  const k = key(chat, call), allowed = rooms.get(k) ?? new Set<string>();
  allowed.add(kind + ':' + id);
  rooms.set(k, allowed);
  if (rooms.size > 256) rooms.delete(rooms.keys().next().value!);
}

export function forgetRoom(s: Scope, chat: string, call: string): void {
  grants.get(s.db)?.delete(key(chat, call));
}

export function granted(s: Scope, chat: string, call: string, kind: Kind, id: string): boolean {
  return grants.get(s.db)?.get(key(chat, call))?.has(kind + ':' + id) === true;
}

export function agentAdmitted(s: Scope, conversationId: string, callId: string, agentId: string): boolean {
  const chat = quiet(() => s.chats.get(conversationId), undefined);
  return !chat?.settings || roomEntry(chat) === 'open' || granted(s, conversationId, callId, 'agent', agentId);
}

/** A holderOut row keeps the starter's place, not a live seat or permission to answer requests. */
export function roomStarter(record: CallRecord, s?: Scope): string | undefined {
  // Direct entry may switch to Ask while only a linked member is in. The writing PC's owner
  // can still take the empty place by joining, but cannot approve anything before that.
  if (s && record.holderOut && !record.personId && record.participant === 'device:meeting'
    && record.pc && record.pc === thisPc(s)) return ownerPersonId(s);
  return record.participant.startsWith('device:') && !isNobodysLeg(record) ? record.personId : undefined;
}

function admitted(s: Scope, chat: string, call: string, record: CallRecord | undefined, id?: string): boolean {
  const room = s.chats.get(chat);
  if (!room?.settings || roomEntry(room) === 'open') return true;
  return !!id && (granted(s, chat, call, 'person', id) || record?.id === call
    && (roomStarter(record, s) === id || callDevices(record).some(leg => leg.personId === id)));
}

export function requireRoom(s: Scope, chat: string, call: string, record: CallRecord, id?: string): void {
  if (!admitted(s, chat, call, record, id)) throw new WorkforceError('forbidden', 'Ask to join this meeting first.');
}

export function admittedNote(s: Scope, chat: string, call: string, record: CallRecord | undefined, leg: CallJoin): boolean {
  return isNobodysLeg(leg) || admitted(s, chat, call, record, leg.personId);
}
