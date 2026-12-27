// Who is in a call, as its row says – the live hub's people (hub.ts refresh: one entry per person
// with that person's devices, never every device under one person), the agents in now (`present`, and in a meeting those
// `listening`, written here for the hub when its roles change) and the display roster calls.live publishes (ring.ts: one entry per agent in and per leg, also of
// a call another PC holds, read from its synced row). Display only: nothing here decides who may answer or move a call
// (call-attach.ts does, by the proven person).
// Owns: those readings of a row and its `present`. Never: the rest of the row, the hub's state or a call's transport.

import { HUMAN_ID } from '../../../shared/ids.ts';
import { callDevices, isNobodysLeg, LEG_PERSON, type CallJoin, type CallMember, type CallRecord } from '../../../shared/model/call.ts';
import type { CallAgentState, CallPersonState, CallRole } from '../../../shared/model/call-live.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { callRowId, ownerPersonId, quiet, thisPc, userOfPerson, writeCallRow } from '../call-row.ts';
import { isMeetingChat } from './calls-chat.ts';

/** The owner of this PC as a call row may name them. */
export interface LegOwner { personId?: string; name?: string; pc?: string }

/** The owner of this PC, as ownLeg compares them. */
export const ownerHere = (s: RuntimeServices): LegOwner => ({ personId: ownerPersonId(s), name: quiet(() => s.settings.get().profile?.name?.trim(), undefined), pc: thisPc(s) });

/** Whether a leg is this PC's owner: by the proven person, else – an older row – by its name, and without one by its PC. The seat in an outside meeting and an agent's picture are nobody's, also on the owner's PC. */
export const ownLeg = (leg: CallJoin, me: LegOwner): boolean =>
  !isNobodysLeg(leg) && (leg.personId && me.personId ? leg.personId === me.personId : leg.person ? leg.person === me.name : !leg.pc || !me.pc || leg.pc === me.pc);

/**
 * The people on a call row's legs: this PC owner's legs (ownLeg) as HUMAN_ID, every other person by their name, without
 * one by their device's (as calls.peers names them) – each with their own devices, the holder's first. The owner without
 * a leg in it shows as 'left' (as before), so the screens and the Bridge always find them.
 */
export function callPeople(record: CallRecord, fallbackName: string, me: LegOwner): CallPersonState[] {
  const ended = record.endedAt !== undefined;
  const legs = ended ? callDevices({ ...record, holderOut: undefined }) : callDevices(record);
  const out: CallPersonState[] = [];
  for (const leg of legs) {
    const own = ownLeg(leg, me);
    const name = leg.person || leg.name;
    const id = own ? HUMAN_ID : `${LEG_PERSON}${name}`;
    let entry = out.find((person) => person.id === id);
    if (entry) entry.devices.push(leg.name);
    else out.push(entry = { id, name: own ? fallbackName : name, state: ended ? 'left' : 'in', devices: [leg.name] });
    const user = own ? undefined : userOfPerson(leg.personId);
    if (user !== undefined && !entry.users?.includes(user)) entry.users = [...(entry.users ?? []), user];
  }
  if (!out.some((person) => person.id === HUMAN_ID)) out.unshift({ id: HUMAN_ID, name: fallbackName, state: 'left', devices: [] });
  return out;
}

/** Whether somebody other than this PC's owner is in the call: by the user their legs proved, so a new name or a namesake changes nothing; by name only where no leg proved one (an older row). */
export const otherIn = (people: readonly CallPersonState[], who: { n?: number; name?: string }): boolean =>
  people.some((person) => person.state === 'in' && person.id !== HUMAN_ID && (person.users && who.n !== undefined ? person.users.includes(who.n) : person.name === who.name));

/** Whether the people have this agent before them: it is in, or it listens in a meeting, where everyone there has a tile (3.1.184). Elsewhere who listens is in the background. */
export const agentSeen = (s: RuntimeServices, conversationId: string, role: CallRole | undefined): boolean => role === 'in' || (role === 'listening' && isMeetingChat(s, conversationId));

/**
 * The hub's roles changed: the agents in now go onto the call's row (the lead first) – in a meeting also those listening,
 * who are there too (3.1.184) –, so the row syncs them to the other PCs. Written only when they differ.
 */
export function writePresent(s: RuntimeServices, state: { conversationId: string; callId: string; lead: string; agents: readonly CallAgentState[] }): void {
  const present = state.agents.filter((agent) => agent.role === 'in').map((agent) => agent.agentId).sort((a, b) => Number(b === state.lead) - Number(a === state.lead));
  const rowId = callRowId(s, state.conversationId, state.callId);
  const listening = isMeetingChat(s, state.conversationId) ? state.agents.filter((agent) => agent.role === 'listening').map((agent) => agent.agentId) : undefined;
  if (rowId) writeCallRow(s, rowId, (record) => (record.present?.join() === present.join() && record.listening?.join() === listening?.join() ? record : { ...record, present, ...(listening ? { listening } : {}) }));
}

/**
 * The roster of a running call: the agents there – in, in a meeting also listening (`live`: this PC's hub entry; without
 * one – another PC holds the call – the row's `present` and `listening`) – and one entry per leg – the person's name and the
 * device. A leg without a person's name (a PC without a profile name) is `ownName` only when it is this PC's owner (`me`);
 * another person's goes by its device, the name calls.peers gives it too: who is heard never hides behind "You".
 */
export function callRoster(record: CallRecord, live: readonly CallAgentState[] | undefined, nameOf: (agentId: string) => string, ownName: string, me: LegOwner = {}): CallMember[] {
  const there = (agent: CallAgentState) => agent.role === 'in' || (agent.role === 'listening' && record.listening?.includes(agent.agentId) === true);
  const agents = live ? live.filter(there).map((agent) => ({ id: agent.agentId, name: agent.name }))
    : [...(record.present ?? []), ...(record.listening ?? [])].map((id) => ({ id, name: nameOf(id) }));
  return [
    ...agents.map((agent) => ({ kind: 'agent' as const, id: agent.id, name: agent.name })),
    ...callDevices(record).map((leg) => ({ kind: 'person' as const, name: leg.person || (ownLeg(leg, me) ? ownName : leg.name), device: leg.name })),
  ];
}
