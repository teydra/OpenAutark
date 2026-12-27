// A room exists here only while this PC holds this exact call. Neither a synced
// row nor a previous call in the same meeting confers any authority.
// Owns: a single synchronous view for admission, questions and suggestions. Never: changes membership.

import { callDevices, callHolder, callState, isNobodysLeg } from '../../../shared/model/call.ts';
import { roomEntry, roomMatching } from '../../../shared/model/room-topics.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { callHub } from '../live/hub-of.ts';
import { callLogOf, ringsOf } from '../wiring.ts';
import { roomRoster } from './roster.ts';

export function currentRoom(s: RuntimeServices, chat: string, call: string) {
  const log = callLogOf(s), holder = log?.holder(call);
  if (!log || !holder) return;
  const listed = ringsOf(s)?.current(chat), row = log.record(chat, call);
  if (!row || row.id !== call || callHolder(row) !== holder || callState(row, s.clock.now()) !== 'running'
    || listed?.callId !== call || listed.state !== 'running') return;
  const room = s.chats.get(chat);
  if (!room || room.archivedAt !== undefined) return;
  const roster = roomRoster(s, chat);
  if (!roster.length) return;
  const present = new Set(callDevices(row).filter(d => !isNobodysLeg(d)).map(d => d.personId));
  const agents = callHub(s)?.state(call)?.agents ?? [];
  const host = !row.holderOut && !isNobodysLeg(row) && row.participant.startsWith('device:')
    && log.live(chat, call, row.participant.slice('device:'.length)) ? row.personId : undefined;
  return {
    chat, call, roster, host, entry: roomEntry(room), matching: roomMatching(room),
    inside: (kind: 'agent' | 'person', id: string) => kind === 'person' ? present.has(id)
      : agents.some(a => a.agentId === id && (a.role === 'in' || a.role === 'listening')),
    who: (kind: 'agent' | 'person', id: string) => roster.find(c => c.kind === kind && c.id === id),
  };
}
export type Current = NonNullable<ReturnType<typeof currentRoom>>;
