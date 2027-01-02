// Where a call the person starts lives and who is in it at the start.
//   chat – this chat; the lead in, the chat's other agents listening (the hub's defaults).
//   pick – the picked agents in (the first is the lead), nobody listening; in this chat when every pick is a member of it,
//          else in the standing "Calls" chat. Picked people are rung into the call (ring-person.ts ringColleague).
//   system – the "Calls" chat; the lead (the personal manager) in as switchboard, every other active agent listening.
// A meeting (a room) opens with no agent in it, also when it is opened again: only one that called or was brought in has a seat.
// A ring the person answers starts with the ringing agent and the ones that joined its ring (or came `with` it) in.
// calls.start (rpc/handlers/calls.ts) asks `startPlace` before it opens the row and `startRoles` after.
// An agent that joins the chat while the call runs listens (lateSeat), also in a meeting: somebody brought it in; when the lead leaves,
// the next one leads (leadAfter).
// Owns: that mapping and who is seated when a call's live state opens or its chat's agents change. Never: the call row
// (call-log.ts) or the roles' state (the hub).

import { quiet } from '../call-row.ts';
import { agentAdmitted } from '../topics/admission.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import type { CallRecord } from '../../../shared/model/call.ts';
import type { CallLiveHub, CallLiveState, CallRole, CallScope } from '../../../shared/model/call-live.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { activeAgents, calledIn, callsChat, isMeetingChat, meetingSeats, startsEmpty, systemLead, voiceLead } from './calls-chat.ts';

type Services = Pick<RuntimeServices, 'db' | 'chats' | 'org' | 'clock'>;

export interface StartPlace {
  conversationId: string;
  scope: CallScope['kind'];
  lead?: string;
  roles?: Record<string, CallRole>;
  /** Picked people (not agents) – rung into the call once it runs. */
  people: string[];
}

/** Where the call lives and its roles at start; `requested` is the chat the device started it in. */
export function startPlace(services: Services, requested: string, scope: CallScope | undefined): StartPlace {
  if (!scope || scope.kind === 'chat') return { conversationId: requested, scope: 'chat', people: [] };
  const agents = activeAgents(services);
  const agentIds = new Set(agents.map((agent) => agent.id));
  if (scope.kind === 'system') {
    const lead = systemLead(services);
    if (!lead) return { conversationId: requested, scope: 'chat', people: [] };
    const roles: Record<string, CallRole> = {};
    for (const agent of agents) roles[agent.id] = agent.id === lead ? 'in' : 'listening';
    return { conversationId: callsChat(services, lead), scope: 'system', lead, roles, people: [] };
  }
  const picked = [...new Set(scope.members)];
  const pickedAgents = picked.filter((id) => agentIds.has(id));
  const people = picked.filter((id) => !agentIds.has(id) && id !== HUMAN_ID);
  const lead = pickedAgents[0];
  if (!lead) return { conversationId: requested, scope: 'chat', people };
  const members = quiet(() => services.chats.members(requested), []).filter((member) => member.leftAt === undefined).map((member) => member.memberId);
  const here = picked.every((id) => id === HUMAN_ID || members.includes(id));
  const conversationId = here ? requested : callsChat(services, lead);
  const roles: Record<string, CallRole> = {};
  for (const id of members) if (agentIds.has(id)) roles[id] = 'out';
  for (const id of pickedAgents) roles[id] = 'in';
  return { conversationId, scope: 'pick', lead, roles, people };
}

/**
 * Who is seated when this PC opens a call's live state: among admitted agents a call that came here keeps who was in;
 * else those brought in and, outside a room, the lead (a rung call's agent, else the chat's voice), everyone else listens.
 * A meeting seats only the agent that rang and those brought in; the other members stay out. `lead` is whose voice the
 * call speaks with, '' without an agent.
 */
export function openingSeats(services: Pick<RuntimeServices, 'db' | 'chats'>, conversationId: string, callId: string, record: Pick<CallRecord, 'ring' | 'agents' | 'present' | 'listening'> | undefined, members: readonly string[]): { lead: string; ins: Set<string>; listened: Set<string> } {
  const room = isMeetingChat(services, conversationId);
  const seats = room ? meetingSeats(record) : undefined;
  const allowed = seats ?? (startsEmpty(services, conversationId) ? calledIn(record) : undefined);
  const ids = members.filter((id) => (!allowed || allowed.has(id)) && agentAdmitted(services, conversationId, callId, id));
  const kept = record?.present?.filter((id) => ids.includes(id)) ?? (seats ? [] : undefined);
  const caller = record?.ring?.by;
  const lead = kept?.[0] ?? (kept && !room ? '' : voiceLead(services, conversationId, ids, caller) ?? '');
  const first = room ? (caller && ids.includes(caller) ? caller : undefined) : lead;
  const ins = new Set(kept ?? [...(first ? [first] : []), ...(record?.agents ?? []).filter((id) => ids.includes(id))]);
  return { lead, ins, listened: new Set(ids.filter((id) => !ins.has(id))) };
}

/**
 * The seat of an agent that joins the call's chat while the call runs: a pick lets nobody else in; in a room it listens,
 * as somebody brought it in, and leads when the call has none yet; elsewhere it listens, or comes in and leads a call of people only.
 */
export function lateSeat(services: Pick<RuntimeServices, 'db' | 'chats'>, state: Pick<CallLiveState, 'conversationId' | 'callId' | 'scope' | 'lead'>, agentId: string): { role: CallRole; lead: boolean } {
  if (state.scope === 'pick' || !agentAdmitted(services, state.conversationId, state.callId, agentId)) return { role: 'out', lead: false };
  if (isMeetingChat(services, state.conversationId)) return { role: 'listening', lead: !state.lead };
  return state.lead ? { role: 'listening', lead: false } : { role: 'in', lead: true };
}

/**
 * Who leads once the lead left the call's chat (`ids`: its agents now): the first agent still in, else the chat's voice lead
 * of those listening – outside a room it comes in, as at the start –, else nobody ('').
 */
export function leadAfter(services: Pick<RuntimeServices, 'chats'>, state: Pick<CallLiveState, 'conversationId' | 'agents'>, ids: readonly string[]): { lead: string; comesIn: boolean } {
  const next = state.agents.find((agent) => agent.role === 'in')?.agentId;
  if (next) return { lead: next, comesIn: false };
  const listening = ids.filter((id) => state.agents.some((agent) => agent.agentId === id && agent.role === 'listening'));
  const lead = voiceLead(services, state.conversationId, listening) ?? '';
  return { lead, comesIn: lead !== '' && !isMeetingChat(services, state.conversationId) };
}

/** After an answered ring: the ringing agent leads, it and the agents of its ring are in. */
export function ringRoles(record: Pick<CallRecord, 'ring' | 'agents'>): { lead: string; roles: Record<string, CallRole> } | undefined {
  const by = record.ring?.by;
  if (!by) return undefined;
  const roles: Record<string, CallRole> = { [by]: 'in' };
  for (const id of [...(record.ring?.also ?? []), ...(record.agents ?? [])]) roles[id] = 'in';
  return { lead: by, roles };
}

/** Sets the call's scope, lead and roles on the hub; the live state, or undefined without a hub or when it fails. */
export function configureCall(hub: CallLiveHub | undefined, callId: string, place: Pick<StartPlace, 'scope' | 'lead' | 'roles'>, log?: RuntimeServices['log']): CallLiveState | undefined {
  if (!hub) return undefined;
  try {
    return hub.configure(callId, { scope: place.scope, ...(place.lead ? { lead: place.lead } : {}), ...(place.roles ? { roles: place.roles } : {}) });
  } catch (error) {
    log?.warn('call roles not set', { callId, error: String(error) });
    return quiet(() => hub.state(callId), undefined);
  }
}
