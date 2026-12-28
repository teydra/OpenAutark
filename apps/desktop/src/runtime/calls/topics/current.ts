// A room exists here only while this PC holds this exact call. Neither a synced
// row nor a previous call in the same meeting confers any authority.
// Owns: a single synchronous view for admission, questions and suggestions. Never: changes membership.

import { callDevices, callHolder, callState, isNobodysLeg } from '../../../shared/model/call.ts';
import { roomEntry, roomMatching } from '../../../shared/model/room-topics.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { isOwnPc } from '../../devices/sync/home.ts';
import { isOver, legStay } from '../stay.ts';
import { callHub } from '../live/hub-of.ts';
import { callLogOf, ringsOf } from '../wiring.ts';
import { roomStarter } from './admission.ts';
import { roomRoster } from './roster.ts';

export function currentRoom(s: RuntimeServices, chat: string, call: string) {
  const log = callLogOf(s), holder = log?.holder(call);
  if (!log || !holder) return;
  const listed = ringsOf(s)?.current(chat), row = log.record(chat, call);
  if (!row || row.id !== call || callHolder(row) !== holder || callState(row, s.clock.now()) !== 'running'
    || listed?.callId !== call || listed.state !== 'running') return;
  const room = s.chats.get(chat);
  if (!room || room.archivedAt !== undefined) return;
  const roster = roomRoster(s, chat, undefined, { admission: true });
  if (!roster.length) return;
  const devices = callDevices(row).filter(d => !isNobodysLeg(d));
  const present = new Set(devices.map(d => d.personId));
  const agents = callHub(s)?.state(call)?.agents ?? [];
  const starter = roomStarter(row, s);
  // They may return on another paired device while the original leg is still out.
  const hosts = new Set(devices.filter(d => starter && d.personId === starter && d.participant.startsWith('device:')
    && !isOver(row, legStay(row, d)) && (d.pc === row.pc ? log.live(chat, call, d.participant.slice('device:'.length))
      : !!d.pc && isOwnPc(s.db, d.pc) && s.devices.online(d.pc))).map(d => d.pc));
  const host = hosts.size ? starter : undefined;
  return {
    chat, call, roster, starter, host, canApprove: (pc = row.pc) => hosts.has(pc),
    entry: roomEntry(room), matching: roomMatching(room),
    inside: (kind: 'agent' | 'person', id: string) => kind === 'person' ? present.has(id)
      : agents.some(a => a.agentId === id && (a.role === 'in' || a.role === 'listening')),
    who: (kind: 'agent' | 'person', id: string) => roster.find(c => c.kind === kind && c.id === id),
  };
}
export type Current = NonNullable<ReturnType<typeof currentRoom>>;
