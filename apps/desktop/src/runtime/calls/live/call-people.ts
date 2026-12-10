// Calls v3 (08.12.2026): who is in a call, as its row says – the live hub's people (hub.ts refresh: one entry per person
// with that person's devices, never every device under one person), the agents in now (`present`, and in a meeting those
// `listening`, written here for the hub when its roles change) and the display roster calls.live publishes (ring.ts: one entry per agent in and per leg, also of
// a call another PC holds, read from its synced row). Display only: nothing here decides who may answer or move a call
// (call-attach.ts does, by the proven person).
// Owns: those readings of a row and its `present`. Never: the rest of the row, the hub's state or a call's transport.

import { HUMAN_ID } from '../../../shared/ids.ts';
import { callDevices, type CallJoin, type CallMember, type CallRecord } from '../../../shared/model/call.ts';
import type { CallAgentState, CallPersonState } from '../../../shared/model/call-live.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { callRowId, writeCallRow } from '../call-row.ts';
import { isRoomChat } from './calls-chat.ts';

/** CallPersonState.id prefix of another person's legs in a call (their PC's profile name; display only). */
export const LEG_PERSON = 'leg:';

/**
 * The people on a call row's legs: this PC owner's legs (their proven person, else – an older row – their profile name or
 * none) as HUMAN_ID, every other person by their name – each with their own devices, the holder's first. The owner without
 * a leg in it shows as 'left' (as before), so the screens and the Bridge always find them.
 */
export function callPeople(record: CallRecord, fallbackName: string, me: { personId?: string; name?: string }): CallPersonState[] {
  const ended = record.endedAt !== undefined;
  const legs = ended ? callDevices({ ...record, holderOut: undefined }) : callDevices(record);
  const own = (leg: CallJoin) => (leg.personId && me.personId ? leg.personId === me.personId : !leg.person || leg.person === me.name);
  const out: CallPersonState[] = [];
  for (const leg of legs) {
    const id = own(leg) ? HUMAN_ID : `${LEG_PERSON}${leg.person}`;
    const found = out.find((person) => person.id === id);
    if (found) found.devices.push(leg.name);
    else out.push({ id, name: own(leg) ? fallbackName : leg.person!, state: ended ? 'left' : 'in', devices: [leg.name] });
  }
  if (!out.some((person) => person.id === HUMAN_ID)) out.unshift({ id: HUMAN_ID, name: fallbackName, state: 'left', devices: [] });
  return out;
}

/**
 * The hub's roles changed: the agents in now go onto the call's row (the lead first) – in a meeting also those listening,
 * who are there too (3.1.184) –, so the row syncs them to the other PCs. Written only when they differ.
 */
export function writePresent(s: RuntimeServices, state: { conversationId: string; callId: string; lead: string; agents: readonly CallAgentState[] }): void {
  const present = state.agents.filter((agent) => agent.role === 'in').map((agent) => agent.agentId).sort((a, b) => Number(b === state.lead) - Number(a === state.lead));
  const rowId = callRowId(s, state.conversationId, state.callId);
  const listening = isRoomChat(s, state.conversationId) ? state.agents.filter((agent) => agent.role === 'listening').map((agent) => agent.agentId) : undefined;
  if (rowId) writeCallRow(s, rowId, (record) => (record.present?.join() === present.join() && record.listening?.join() === listening?.join() ? record : { ...record, present, ...(listening ? { listening } : {}) }));
}

/**
 * The roster of a running call: the agents there – in, in a meeting also listening (`live`: this PC's hub entry; without
 * one – another PC holds the call – the row's `present` and `listening`) – and one entry per leg – the person's name (this PC's owner: `ownName`) and the device.
 */
export function callRoster(record: CallRecord, live: readonly CallAgentState[] | undefined, nameOf: (agentId: string) => string, ownName: string): CallMember[] {
  const there = (agent: CallAgentState) => agent.role === 'in' || (agent.role === 'listening' && record.listening?.includes(agent.agentId) === true);
  const agents = live ? live.filter(there).map((agent) => ({ id: agent.agentId, name: agent.name }))
    : [...(record.present ?? []), ...(record.listening ?? [])].map((id) => ({ id, name: nameOf(id) }));
  return [
    ...agents.map((agent) => ({ kind: 'agent' as const, id: agent.id, name: agent.name })),
    ...callDevices(record).map((leg) => ({ kind: 'person' as const, name: leg.person || ownName, device: leg.name })),
  ];
}
