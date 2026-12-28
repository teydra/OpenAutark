// Presence isn't a chat member list, the last transcript or a list of devices.
// Owns: the intersection of live calls, occupied seats and current room rights.
// Never: rings, joins, reads speech, or keeps an answer for the next turn.

import { callDevices, callState } from '../../../shared/model/call.ts';
import type { RoomCandidate } from '../../../shared/model/room-topics.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { whileHere } from '../../devices/removed-here.ts';
import { DevicesRepo } from '../../devices/repo.ts';
import { fromEmployer } from '../../devices/sync/employee.ts';
import { linkOf } from '../../devices/sync/home.ts';
import { callRecordOf, ownerPersonId, personOfPc, thisPc } from '../call-row.ts';
import { callLogOf, ringsOf } from '../wiring.ts';
import { confirmAt, joined, seated, type Check, type Proof } from './presence-peer.ts';
import { employerPresence, type Room } from './presence-seat.ts';
import { roomRoster } from './roster.ts';

interface Peer { pc: string; id: string; joined: boolean }
interface Snapshot {
  check: Check;
  roster: RoomCandidate[];
  local?: string;
  holder?: string;
  agents?: string[];
  peers: Peer[];
}

function snapshot(s: RuntimeServices, check: Check): Snapshot | undefined {
  const { conversationId, callId, viewer } = check;
  const log = callLogOf(s);
  if (!log) return;
  const roster = roomRoster(s, conversationId, viewer);
  if (!roster.length) return;
  const record = callRecordOf(s, conversationId, callId);
  if (!record || record.id !== callId || callState(record, s.clock.now()) !== 'running') return;
  const pc = thisPc(s);
  const holder = record.pc === pc ? undefined : record.pc;
  const agents = holder ? undefined : seated(s, log, conversationId, callId);
  if (!holder && !agents) return;
  const me = ownerPersonId(s);
  const local = joined(s, log, conversationId, record, pc, me) ? me : undefined;
  const peers: Peer[] = [];
  const devices = new DevicesRepo(s.db);
  for (const other of new Set([holder, ...callDevices(record).map(d => d.pc)])) {
    if (!other || other === pc) continue;
    const device = devices.get(other);
    if (!device || !linkOf(device) || device.user === undefined || !s.devices.online(other)) continue;
    const id = personOfPc(device);
    if (!roster.some(c => c.kind === 'person' && c.id === id)) continue;
    const inRow = joined(s, log, conversationId, record, other, id);
    if (other === holder || inRow) peers.push({ pc: other, id, joined: inRow });
  }
  if (holder && !peers.some(p => p.pc === holder)) return;
  return { check, roster, local, holder, agents, peers };
}

function project(view: Snapshot, proofs?: Map<string, Proof>): Room[] {
  const { check: { conversationId, callId }, peers, holder, local, roster } = view;
  const agents = holder ? proofs?.get(holder)?.agents : view.agents;
  if (!agents) return [];
  const present = new Set(peers.filter(p => p.joined && (!proofs || proofs.get(p.pc)?.here)).map(p => p.id));
  if (local) present.add(local);
  const people = roster.filter(c => c.kind === 'person' ? present.has(c.id) : agents.includes(c.id))
    .map(({ id, kind, name }) => ({ id, kind, name }));
  return [{ conversationId, callId, people }];
}

/** Synchronous recheck for a question being delivered on its holding PC.
 * Remote joins here are the holder's current rows on still reachable links;
 * use confirmedPresence before requesting entry and for the agent's read. */
export function roomPresence(s: RuntimeServices, agentId: string): Room[] {
  return (callLogOf(s)?.running() ?? []).flatMap(({ conversationId, callId }) => {
    const view = snapshot(s, { conversationId, callId, viewer: agentId });
    return view ? project(view) : [];
  });
}

/** Only an explicit lookup asks another PC. No synced row proves a live seat
 * by itself. After the wait, re-read access, holder, devices and local seats.
 * A company agent moved to a member's PC hears it from the company; asking in
 * a room (onlyCallId) stays with the PC that holds the call. */
export async function confirmedPresence(s: RuntimeServices, agentId: string, signal?: AbortSignal, onlyCallId?: string): Promise<Room[]> {
  const stay = whileHere(s.db);
  const stop = signal ? AbortSignal.any([signal, stay]) : stay;
  if (stop.aborted) return [];
  if (fromEmployer(s.db, agentId, true)) return onlyCallId === undefined ? employerPresence(s, agentId, stop) : [];
  const checks = (ringsOf(s)?.running() ?? []).flatMap(({ conversationId, callId }) => {
    if (onlyCallId !== undefined && callId !== onlyCallId) return [];
    const view = snapshot(s, { conversationId, callId, viewer: agentId });
    return view ? [view] : [];
  });
  const results = await Promise.all(checks.map(async view => {
    const replies = await Promise.all(view.peers.map(p => confirmAt(s, p.pc, view.check, stop)));
    return { view, replies };
  }));
  if (stop.aborted) return [];
  return results.flatMap(({ view, replies }) => {
    const now = snapshot(s, view.check);
    if (!now || now.holder !== view.holder) return [];
    const proofs = new Map<string, Proof>();
    view.peers.forEach(({ pc, id }, i) => {
      const proof = replies[i];
      if (proof && now.peers.some(p => p.pc === pc && p.id === id)) proofs.set(pc, proof);
    });
    return project(now, proofs);
  });
}
