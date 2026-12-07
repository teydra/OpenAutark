// Calls rebuilt (DESIGN 07.12.2026 §2.3, §2.6): where a call the person starts lives and who is in it at the start.
//   chat – this chat; the lead in, the chat's other agents listening (the hub's defaults).
//   pick – the picked agents in (the first is the lead), nobody listening; in this chat when every pick is a member of it,
//          else in the standing "Calls" chat. Picked people are rung into the call (ring-person.ts ringColleague).
//   system – the "Calls" chat; the lead (the personal manager) in as switchboard, every other active agent listening.
// A ring the person answers starts with the ringing agent and the ones that joined its ring (or came `with` it) in.
// calls.start (rpc/handlers/calls.ts) asks `startPlace` before it opens the row and `startRoles` after.
// Owns: that mapping. Never: the call row (call-log.ts) or the roles' state (the hub).

import { HUMAN_ID } from '../../../shared/ids.ts';
import type { CallRecord } from '../../../shared/model/call.ts';
import type { CallLiveHub, CallLiveState, CallRole, CallScope } from '../../../shared/model/call-live.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { activeAgents, callsChat, systemLead } from './calls-chat.ts';

type Services = Pick<RuntimeServices, 'db' | 'chats' | 'org' | 'clock'>;

const quiet = <T>(read: () => T, fallback: T): T => { try { return read(); } catch { return fallback; } };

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
